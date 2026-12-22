import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import xlsx from 'xlsx';

function loadModule(path, dependencies = {}) {
  const source = ts.transpileModule(readFileSync(path, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, experimentalDecorators: true },
  }).outputText;
  const exports = {};
  vm.runInNewContext(source, {
    exports,
    require: name => name === '@angular/core' ? { Injectable: () => value => value } : dependencies[name],
  });
  return exports;
}

const parserModule = loadModule('src/app/services/workbook-parser.service.ts', {
  './meal-data.service': { DAY_NAMES: ['пн', 'вт', 'ср', 'чт', 'пт'] },
});
const { mealIconForTitle, WorkbookParserService } = parserModule;
const plain = value => JSON.parse(JSON.stringify(value));

test('meal title icons recognize titles, skip counters and mark unknowns', () => {
  assert.equal(mealIconForTitle('ЗАВТРАК'), '🍳');
  assert.equal(mealIconForTitle('Горячее / супы'), '🍗');
  assert.equal(mealIconForTitle('Выбрано'), undefined);
  assert.equal(mealIconForTitle('КОЛ-ВО'), undefined);
  assert.equal(mealIconForTitle('Паста'), '❓');
});

test('columns retain order and icons when values are empty or calculated', () => {
  const sheet = xlsx.utils.aoa_to_sheet([
    [], [],
    ['Сотрудник', 'Паста', 'Выбрано', 'Завтрак', 'Кол-во', 'Суп', 'Салат', 'Итог', 'Десерт'],
    ['Test Employee', null, 'yes', 'Омлет', 1, 'Суп дня', 'calculated', 'total'],
  ]);
  sheet.G4 = { t: 's', v: 'calculated', f: 'A1' };
  sheet.H4 = { t: 's', v: 'total', f: 'SUM(A1)' };
  const parsed = new WorkbookParserService().parseWorkbook({ SheetNames: ['пн'], Sheets: { пн: sheet } }, xlsx, false);
  assert.deepEqual(plain(parsed.icons.пн), ['❓', '🍳', '🍲', '🥗', '❓', '🍰']);
  assert.deepEqual(plain(parsed.sheetData['Test Employee'].пн), [null, 'Омлет', 'Суп дня']);
  assert.equal(parsed.icons.пн[1], '🍳');
  assert.equal(parsed.icons.пн[2], '🍲');
});

test('days without meal data do not store icons', () => {
  const sheet = xlsx.utils.aoa_to_sheet([
    [], [],
    ['Сотрудник', 'Завтрак', 'Паста'],
    ['Test Employee', null, null],
  ]);
  const parsed = new WorkbookParserService().parseWorkbook({ SheetNames: ['пн'], Sheets: { пн: sheet } }, xlsx, false);
  assert.deepEqual(plain(parsed.icons), {});
});
