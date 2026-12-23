import { Injectable } from '@angular/core';
import type * as XLSXTypes from 'xlsx';
import { DAY_NAMES, MealDataService } from './meal-data.service';
import { StorageService } from './storage.service';
import { ParsedWorkbook, WorkbookParserService } from './workbook-parser.service';

type XLSXWorkbook = XLSXTypes.WorkBook & { fileName?: string | null };

@Injectable({ providedIn: 'root' })
export class SheetImportService {
  private pendingImport: { icons: ParsedWorkbook['icons']; sheetData: ParsedWorkbook['sheetData']; sheetDate: Date | null; foodInfo: Record<string, any>; sheetUrl: string } | null = null;
  private pendingAddition: { sheetUrl: string; icons: ParsedWorkbook['icons']; sheetData: ParsedWorkbook['sheetData']; foodInfo: Record<string, any> } | null =
    null;
  constructor(
    private meals: MealDataService,
    private storage: StorageService,
    private parser: WorkbookParserService,
  ) {}

  async import(link: string): Promise<string | null> {
    if (!link.trim()) throw new Error('Пожалуйста, введите ссылку');
    const sheetId = this.extractId(link.trim());
    if (!sheetId) {
      throw new Error('Неверная ссылка на Google-таблицу');
    }
    const sheetUrl = this.getSheetUrl(sheetId);
    const parsed = await this.downloadData(sheetUrl, false);
    if (!parsed.sheetDate) {
      this.pendingImport = { ...parsed, sheetUrl };
      return null;
    }
    const date = this.saveImport(parsed, sheetUrl);
    this.meals.reload();
    this.meals.selectWeek(date);
    return date;
  }

  completeImport(date: string): void {
    if (!this.pendingImport) return;
    const parsed = this.pendingImport;
    this.pendingImport = null;
    const selectedDate = new Date(`${date}T00:00:00`);
    const weekday = selectedDate.getDay();
    selectedDate.setDate(selectedDate.getDate() - weekday + (weekday === 0 ? -6 : 1));
    parsed.sheetDate = selectedDate;
    const week = this.saveImport(parsed, parsed.sheetUrl);
    this.meals.reload();
    this.meals.selectWeek(week);
  }

  cancelPendingImport(): void {
    this.pendingImport = null;
  }

  private saveImport(parsed: ParsedWorkbook, sheetUrl: string): string {
    const { sheetData, sheetDate, foodInfo, icons } = parsed;
    const week = this.getDateString(sheetDate!);
    this.storage.dropOldSheets(this.getDateString(this.getMonday()));
    this.storage.setSheetData(week, sheetData, sheetUrl, icons);
    this.storage.setFoodInfo(week, foodInfo);
    return week;
  }

  async availableDays(link: string, mode: 'replace' | 'add' = 'replace'): Promise<string[]> {
    if (!link.trim()) throw new Error('Пожалуйста, введите ссылку');
    const sheetId = this.extractId(link.trim());
    if (!sheetId) {
      throw new Error('Неверная ссылка на Google-таблицу');
    }
    const sheetUrl = this.getSheetUrl(sheetId);
    this.pendingAddition = null;
    const { sheetData, foodInfo, icons } = await this.downloadData(sheetUrl, false);
    const days = mode === 'add' ? DAY_NAMES : this.parser.getAvailableDays(sheetData);
    if (!days.length) {
      throw new Error('Не удалось найти дни с едой');
    }
    this.pendingAddition = { sheetUrl, sheetData, foodInfo, icons };
    return days;
  }

  async addDays(
    date: string,
    link: string,
    days: string[],
    mode: 'replace' | 'add',
    makeMain = false,
  ): Promise<void> {
    if (!link.trim()) throw new Error('Пожалуйста, введите ссылку');
    const sheetId = this.extractId(link.trim());
    if (!sheetId) {
      throw new Error('Неверная ссылка на Google-таблицу');
    }
    const sheetUrl = this.getSheetUrl(sheetId);
    const pending =
      this.pendingAddition?.sheetUrl === sheetUrl
        ? this.pendingAddition
        : await this.downloadData(sheetUrl, false);
    const { sheetData, foodInfo, icons } = pending;
    this.pendingAddition = null;
    const currentData = this.storage.getSheetData(date) ?? {};
    this.storage.ensureWeek(date);
    if (Object.keys(foodInfo).length) {
      const currentInfo = this.storage.getFoodInfo(date);
      Object.assign(currentInfo, foodInfo);
      this.storage.setFoodInfo(date, currentInfo);
    }
    if (mode === 'add') {
      const sourceDay = this.parser.getAvailableDays(sheetData)[0] ?? Object.keys(icons)[0];
      const offset = this.storage.getDayIcons(date)[days[0]]?.length ?? 0;
      this.parser.mergeFoodIntoDay(currentData, sheetData, days[0], offset, sourceDay);
      this.storage.setSheetData(date, currentData);
      this.storage.setAddedFoodLink(date, sheetUrl, days[0], { [days[0]]: icons[sourceDay] ?? [] });
      this.storage.clearMealStatusDays(date, [days[0]]);
    } else {
      this.parser.mergeSheetDays(currentData, sheetData, days);
      this.storage.setSheetData(date, currentData);
      if (makeMain) {
        this.storage.setMainSheetLink(date, sheetUrl, icons, days);
      } else {
        this.storage.setAddedSheetLink(date, sheetUrl, days, icons);
      }
      this.storage.clearMealStatusDays(date, days);
    }
    this.meals.reload();
    this.meals.selectWeek(date);
  }

  async addMenu(date: string, link: string): Promise<void> {
    if (!link.trim()) throw new Error('Пожалуйста, введите ссылку');
    const sheetId = this.extractId(link.trim());
    if (!sheetId) {
      throw new Error('Неверная ссылка на Google-таблицу');
    }
    const sheetUrl = this.getSheetUrl(sheetId);
    const importedInfo = await this.downloadFoodInfo(sheetUrl);
    const currentInfo = this.storage.getFoodInfo(date);
    Object.assign(currentInfo, importedInfo);
    this.storage.setFoodInfo(date, currentInfo);
    this.storage.addMenuLink(date, sheetUrl);
    this.meals.reload();
    this.meals.selectWeek(date);
  }

  async refresh(): Promise<void> {
    const date = this.meals.selectedWeek();
    const links = date ? this.storage.getSheetLinks(date) : null;
    if (!date || !links || (!links.main && !links.days.length && !links.menu.length)) {
      return;
    }
    const { sheetData, foodInfo, icons } = links.main
      ? await this.downloadData(links.main.url, false)
      : { sheetData: {}, foodInfo: {}, icons: {} as Record<string, string[]> };
    if (links.main) links.main.icons = icons;
    const activeIcons = { ...icons };
    for (const addition of links.days) {
      const { sheetData: addedData, foodInfo: addedFoodInfo, icons: addedIcons } = await this.downloadData(addition.url, false);
      const sourceDay = this.parser.getAvailableDays(addedData)[0] ?? Object.keys(addedIcons)[0];
      addition.icons = addition.mode === 'add' ? { [addition.days[0]]: addedIcons[sourceDay] ?? [] } : addedIcons;
      Object.assign(foodInfo, addedFoodInfo);
      if (addition.mode === 'add') {
        const day = addition.days[0];
        this.parser.mergeFoodIntoDay(sheetData, addedData, day, activeIcons[day]?.length ?? 0, sourceDay);
        activeIcons[day] = [...(activeIcons[day] ?? []), ...(addition.icons[day] ?? [])];
      } else {
        this.parser.mergeSheetDays(sheetData, addedData, addition.days);
        for (const day of addition.days) activeIcons[day] = addedIcons[day] ?? [];
      }
    }
    for (const menuLink of links.menu) {
      Object.assign(foodInfo, await this.downloadFoodInfo(menuLink));
    }
    this.storage.setSheetLinks(date, links);
    this.storage.setSheetData(date, sheetData);
    this.storage.setFoodInfo(date, foodInfo);
    this.meals.reload();
    this.meals.selectWeek(date);
  }

  private async downloadData(sheetUrl: string, requireDate = true) {
    const workbook = await this.downloadWorkbook(sheetUrl);
    return this.parser.parseWorkbook(workbook, await import('xlsx'), requireDate);
  }

  private async downloadWorkbook(sheetUrl: string): Promise<XLSXWorkbook> {
    const response = await fetch(`${sheetUrl}/export?format=xlsx`, {
      method: 'GET',
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      },
    });
    if (!response.ok) {
      throw new Error(`Ошибка загрузки таблицы: ${response.statusText}`);
    }
    const arrayBuffer = await response.arrayBuffer();
    const XLSX = await import('xlsx');
    const workbook = XLSX.read(arrayBuffer, { type: 'array' }) as XLSXWorkbook;
    const disposition = response.headers.get('Content-Disposition');
    const filename = disposition?.match(/(?:^|;)\s*filename\s*=\s*(?:"([^"]*)"|([^;]*))/i);
    workbook.fileName = filename ? (filename[1] ?? filename[2]).trim() : null;
    return workbook;
  }

  private async downloadFoodInfo(sheetUrl: string): Promise<Record<string, any>> {
    const workbook = await this.downloadWorkbook(sheetUrl);
    const foodInfo = this.parser.getFoodInfo(workbook, await import('xlsx'));
    if (Object.keys(foodInfo).length) {
      return foodInfo;
    }
    throw new Error('Не удалось найти меню');
  }

  private extractId(url: string): string | null {
    const match = url.match(/\/d\/([a-zA-Z0-9-_]+)/);
    return match ? match[1] : null;
  }

  private getSheetUrl(sheetId: string): string {
    return `https://docs.google.com/spreadsheets/d/${sheetId}`;
  }

  private getMonday(): Date {
    const date = new Date();
    const day = date.getDay();
    date.setDate(date.getDate() - day + (day === 0 ? -6 : 1));
    return date;
  }

  private getDateString(date: Date): string {
    const year = date.getFullYear();
    const month = `${date.getMonth() + 1}`.padStart(2, '0');
    const day = `${date.getDate()}`.padStart(2, '0');
    return `${year}-${month}-${day}`;
  }
}
