import { Injectable, signal } from '@angular/core';
import { StorageService, SavedSheet } from './storage.service';
import { FoodInfo, MealDayStatus, MealStatus, MealView, mealNames } from '../models/meal-view';

export const DAY_NAMES = ['пн', 'вт', 'ср', 'чт', 'пт'];
const saladKeywords = ['цезарь', 'салат', 'оливье', 'спаржа', 'морковь', 'капуста'];
const nutritionKeys = ['calories', 'protein', 'fat', 'carbs'] as const;

function formatNutrition(value: number | undefined, index: number): string {
  return value == null ? '' : String(value) + (index === 0 ? ' ккал' : ' г');
}

function sumNutrition(items: MealView[], key: (typeof nutritionKeys)[number]): number | undefined {
  let total: number | undefined;
  for (const item of items) {
    const value = item.info?.[key];
    if (value != null) total = (total ?? 0) + value;
  }
  return total;
}

function nutritionShare(value: number | undefined, total: number | undefined): string {
  const ratio = total != null && total > 0 ? Math.min(1, Math.max(0, (value ?? 0) / total)) : 0;
  return ratio * 100 + '%';
}

@Injectable({ providedIn: 'root' })
export class MealDataService {
  readonly sheets = signal<SavedSheet[]>([]);
  readonly selectedWeek = signal('');
  readonly selectedEmployee = signal('');
  readonly selectedDay = signal('');
  readonly error = signal('');
  readonly loading = signal(false);
  readonly data = signal<Record<string, Record<string, (string | null)[]>>>({});
  readonly icons = signal<Record<string, string[]>>({});
  readonly foodInfo = signal<Record<string, FoodInfo>>({});
  readonly employees = signal<string[]>([]);
  readonly meals = signal<(string | null)[]>([]);
  readonly eaten = signal<number[]>([]);
  readonly reserved = signal<number[]>([]);
  readonly days = signal<string[]>(DAY_NAMES);
  readonly mascot = signal('donkey');
  readonly displayNutrition = signal(false);
  readonly displayTotalNutrition = signal(false);

  constructor(private storage: StorageService) {
    const settings = storage.getSettings();
    this.mascot.set(settings.mascot ?? 'donkey');
    this.displayNutrition.set(settings.displayNutrition ?? false);
    this.displayTotalNutrition.set(settings.displayTotalNutrition ?? false);
    this.selectedEmployee.set(settings.employee ?? '');
    this.reload();
  }

  setDisplayNutrition(displayNutrition: boolean): void {
    this.displayNutrition.set(displayNutrition);
    this.storage.setSettings({ displayNutrition });
  }

  setDisplayTotalNutrition(displayTotalNutrition: boolean): void {
    this.displayTotalNutrition.set(displayTotalNutrition);
    this.storage.setSettings({ displayTotalNutrition });
  }

  reload(): void {
    this.sheets.set(this.storage.getSheets());
    if (!this.selectedWeek() || !this.storage.getSheetData(this.selectedWeek())) {
      const dates = this.storage.getSheetDates().sort();
      this.selectWeek(this.defaultWeek(dates));
    } else {
      this.selectWeek(this.selectedWeek());
    }
  }

  selectWeek(date: string): void {
    this.selectedWeek.set(date);
    this.data.set(date ? (this.storage.getSheetData(date) ?? {}) : {});
    this.icons.set(date ? this.storage.getDayIcons(date) : {});
    this.foodInfo.set(date ? this.storage.getFoodInfo(date) : {});
    this.employees.set(Object.keys(this.data()).sort());
    const remembered = this.storage.getSettings().employee ?? '';
    this.selectedEmployee.set(this.employees().includes(remembered) ? remembered : '');
    this.selectedDay.set(this.defaultDay());
    this.selectEmployee(this.selectedEmployee(), false);
  }

  selectEmployee(employee: string, remember = true): void {
    this.selectedEmployee.set(employee);
    if (remember) {
      this.storage.setSettings({ employee: employee || undefined });
    }
    const employeeData = this.data()[employee] ?? {};
    this.days.set(DAY_NAMES.filter((day) => (employeeData[day]?.length ?? 0) > 0));
    if (!this.days().includes(this.selectedDay())) {
      const desired = DAY_NAMES.indexOf(this.selectedDay() || this.defaultDay());
      const next = DAY_NAMES.slice(desired).find((day) => this.days().includes(day));
      const previous = DAY_NAMES.slice(0, desired)
        .reverse()
        .find((day) => this.days().includes(day));
      this.selectedDay.set(next ?? previous ?? '');
    }
    this.selectDay(this.selectedDay());
  }

  selectDay(day: string): void {
    this.selectedDay.set(day);
    const employeeData = this.data()[this.selectedEmployee()] ?? {};
    this.meals.set(employeeData[day] ?? []);
    const status = this.storage.getMealStatuses(this.selectedWeek())[this.selectedEmployee()]?.[day];
    this.eaten.set(status?.eaten ?? []);
    this.reserved.set(status?.reserved ?? []);
  }

  cycleMealStatus(index: number): MealStatus {
    const date = this.selectedWeek(),
      employee = this.selectedEmployee(),
      day = this.selectedDay();
    if (!date || !employee || !day) {
      return 'normal';
    }
    const all = this.storage.getMealStatuses(date);
    const current = all[employee]?.[day] ?? { eaten: [], reserved: [] };
    const status = this.mealStatus(index, current);
    const next: MealDayStatus = {
      eaten: current.eaten.filter(item => item !== index),
      reserved: current.reserved.filter(item => item !== index),
    };
    const nextStatus = status === 'normal' ? 'reserved' : status === 'reserved' ? 'eaten' : 'normal';
    if (nextStatus === 'reserved') next.reserved.push(index);
    if (nextStatus === 'eaten') next.eaten.push(index);
    all[employee] = { ...(all[employee] ?? {}), [day]: next };
    this.storage.setMealStatuses(date, all);
    this.eaten.set(next.eaten);
    this.reserved.set(next.reserved);
    return nextStatus;
  }

  private mealStatus(index: number, status: MealDayStatus): MealStatus {
    return status.eaten.includes(index) ? 'eaten' : status.reserved.includes(index) ? 'reserved' : 'normal';
  }

  deleteWeek(date: string): void {
    for (const key of [
      `sheetData_${date}`,
      `sheetLink_${date}`,
      `eaten_${date}`,
      `foodInfo_${date}`,
    ]) {
      localStorage.removeItem(key);
    }
    localStorage.setItem(
      'sheetDates',
      JSON.stringify(this.storage.getSheetDates().filter((item) => item !== date)),
    );
    if (this.selectedWeek() === date) this.selectedWeek.set('');
    this.reload();
  }

  updateMascot(): void {
    const next = this.mascot() === 'donkey' ? 'cake' : 'donkey';
    this.storage.setSettings({ mascot: next });
    this.mascot.set(next);
  }

  itemsForDay(day: string): MealView[] {
    const values = this.data()[this.selectedEmployee()]?.[day] ?? [];
    const status =
      day === this.selectedDay()
        ? { eaten: this.eaten(), reserved: this.reserved() }
        : (this.storage.getMealStatuses(this.selectedWeek())[this.selectedEmployee()]?.[day] ?? { eaten: [], reserved: [] });
    return values.flatMap((name, index) => {
      if (!name) return [];
      const info = this.foodInfo()[name.trim()];
      const numbers = nutritionKeys.map(key => info?.[key]);
      const defaultIcon = this.icons()[day]?.[index] ?? '';
      const icon = defaultIcon === '🍗' && saladKeywords.some(keyword => name.toLocaleLowerCase().includes(keyword))
        ? '🥗'
        : defaultIcon;
      return [
        {
          index,
          icon,
          name,
          ...mealNames(name),
          info,
          checked: status.eaten.includes(index),
          status: this.mealStatus(index, status),
          hasNutrition: numbers.some((value) => value != null),
          nutrition: numbers.map(formatNutrition),
        },
      ];
    });
  }

  dailyNutrition(items: MealView[]): (number | undefined)[] {
    return nutritionKeys.map((key) => sumNutrition(items, key));
  }

  mealNutritionShare(item: MealView, index: number, total: number | undefined): string {
    return nutritionShare(item.info?.[nutritionKeys[index]], total);
  }

  nutritionTotals(
    items: MealView[],
    totals = this.dailyNutrition(items),
  ): { text: string; progress: string | null }[] | null {
    if (totals.every((total) => total == null)) return null;

    const checkedItems = items.filter((item) => item.checked);
    const hasCheckedItems = checkedItems.length > 0;
    return totals.map((total, index) => {
      const value = hasCheckedItems ? sumNutrition(checkedItems, nutritionKeys[index]) : total;
      const roundedValue =
        value == null ? undefined : index === 0 ? Math.round(value) : Number(value.toFixed(2));
      return {
        text: formatNutrition(roundedValue, index),
        progress: hasCheckedItems ? nutritionShare(value, total) : null,
      };
    });
  }

  hasFoodInfo(day: string): boolean {
    return this.itemsForDay(day).some((item) => !!item.info);
  }

  hasMeals(day: string): boolean {
    return (this.data()[this.selectedEmployee()]?.[day]?.length ?? 0) > 0;
  }

  employeeDays(employee: string): string {
    const data = this.data()[employee] ?? {};
    return DAY_NAMES.map((day) => (data[day] ? '●' : '○')).join('');
  }

  employeeIsEmpty(employee: string): boolean {
    return Object.keys(this.data()[employee] ?? {}).length === 0;
  }

  nextDay(direction: -1 | 1): string {
    const index = this.days().indexOf(this.selectedDay());
    return index < 0 ? '' : (this.days()[index + direction] ?? '');
  }

  warningForDay(day: string): boolean {
    const index = DAY_NAMES.indexOf(day);
    if (!this.selectedWeek() || index < 0) return true;
    const date = new Date(this.selectedWeek() + 'T00:00:00');
    date.setDate(date.getDate() + index);
    return date.toDateString() !== new Date().toDateString();
  }

  weekPriority(date = this.selectedWeek()): 'late' | 'normal' | 'early' {
    const monday = new Date();
    const weekday = monday.getDay();
    monday.setDate(monday.getDate() - weekday + (weekday === 0 ? -6 : 1));
    monday.setHours(0, 0, 0, 0);
    const nextMonday = new Date(monday);
    nextMonday.setDate(nextMonday.getDate() + 7);
    const week = new Date(date + 'T00:00:00');
    return week < monday ? 'late' : week >= nextMonday ? 'early' : 'normal';
  }

  isToday(day: string): boolean {
    return this.weekPriority() === 'normal' && DAY_NAMES[new Date().getDay() - 1] === day;
  }

  private defaultWeek(dates: string[]): string {
    const today = new Date();
    const weekday = today.getDay();
    today.setDate(today.getDate() - weekday + (weekday === 0 ? -6 : 1));
    today.setHours(0, 0, 0, 0);
    const next = new Date(today);
    next.setDate(next.getDate() + 7);
    const priority = (value: string) => {
      const date = new Date(`${value}T00:00:00`);
      return date < today ? 3 : date >= next ? 2 : 1;
    };
    return (
      dates.find((date) => priority(date) === 1) ??
      dates.find((date) => priority(date) === 2) ??
      dates[0] ??
      ''
    );
  }

  private defaultDay(): string {
    const weekday = new Date().getDay();
    return DAY_NAMES[weekday - 1] ?? 'пн';
  }
}
