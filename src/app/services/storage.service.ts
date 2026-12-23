import { Injectable } from '@angular/core';
import { MealDayStatus } from '../models/meal-view';

export interface SavedSheet {
  date: string;
  link: string;
  additions: { days: string; link: string }[];
}

export interface SheetSource {
  url: string;
  icons: Record<string, string[]>;
}

interface StoredSheetLinks {
  main: SheetSource | null;
  days: (SheetSource & { days: string[]; mode: 'replace' | 'add' })[];
  menu: string[];
}

interface AppSettings {
  employee?: string;
  mascot?: string;
  displayNutrition?: boolean;
  displayTotalNutrition?: boolean;
  [key: string]: unknown;
}

@Injectable({ providedIn: 'root' })
export class StorageService {
  getSettings(): AppSettings {
    return this.read<AppSettings>('settings') ?? {};
  }

  setSettings(settings: Partial<AppSettings>): void {
    this.write('settings', { ...this.getSettings(), ...settings });
  }

  getSheetDates(): string[] {
    return this.read<string[]>('sheetDates') ?? [];
  }

  getSheets(): SavedSheet[] {
    return this.getSheetDates()
      .sort()
      .map((date) => {
        const links = this.read<any>(`sheetLink_${date}`) ?? { main: null, days: [], menu: [] };
        const additions = (links.days ?? []).map((entry: any) => ({
          days: `${entry.mode === 'add' ? '+' : ''}${entry.days.join('-')}`,
          link: entry.url,
        }));
        additions.push(...(links.menu ?? []).map((link: string) => ({ days: 'меню', link })));
        return { date, link: links.main?.url ?? "", additions };
      });
  }

  getSheetData(date: string): Record<string, Record<string, (string | null)[]>> | null {
    return this.read(`sheetData_${date}`);
  }

  getFoodInfo(date: string): Record<string, any> {
    return this.read(`foodInfo_${date}`) ?? {};
  }

  getMealStatuses(date: string): Record<string, Record<string, MealDayStatus>> {
    const stored = this.read<Record<string, Record<string, MealDayStatus>>>(`eaten_${date}`) ?? {};
    return Object.fromEntries(
      Object.entries(stored).map(([employee, days]) => [
        employee,
        Object.fromEntries(
          Object.entries(days).filter(([, status]) =>
            Array.isArray(status?.eaten) && Array.isArray(status?.reserved),
          ),
        ),
      ]),
    );
  }

  setMealStatuses(date: string, data: Record<string, Record<string, MealDayStatus>>): void {
    this.write(`eaten_${date}`, data);
  }

  setSheetData(date: string, data: unknown, link?: string | null, icons: Record<string, string[]> = {}): void {
    this.write(`sheetData_${date}`, data);
    if (!link) {
      return;
    }

    const dates = this.getSheetDates();
    if (!dates.includes(date)) {
      dates.push(date);
      this.write('sheetDates', dates);
    }
    this.write(`sheetLink_${date}`, { main: { url: link, icons }, days: [], menu: [] });
  }

  setMainSheetLink(date: string, link: string, icons: Record<string, string[]>, days: string[]): void {
    this.ensureWeek(date);
    const links = this.getSheetLinks(date);
    const previousMain = links.main;
    const selectedDays = new Set(days);
    links.days = links.days
      .map(entry => ({ ...entry, days: entry.days.filter(day => !selectedDays.has(day)) }))
      .filter(entry => entry.days.length > 0);
    if (previousMain) {
      const remainingDays = Object.keys(previousMain.icons).filter(day => !selectedDays.has(day));
      if (remainingDays.length) {
        links.days.unshift({ ...previousMain, days: remainingDays, mode: 'replace' });
      }
    }
    links.main = { url: link, icons: Object.fromEntries(days.filter(day => icons[day]).map(day => [day, icons[day]])) };
    this.write(`sheetLink_${date}`, links);
  }

  ensureWeek(date: string): void {
    const dates = this.getSheetDates();
    if (!dates.includes(date)) {
      dates.push(date);
      this.write('sheetDates', dates);
    }
    if (this.read(`sheetData_${date}`) === null) {
      this.write(`sheetData_${date}`, {});
    }
  }

  dropOldSheets(monday: string): void {
    const dates = this.getSheetDates();
    const remaining = dates.filter((date) => date >= monday);
    for (const date of dates.filter((item) => item < monday)) {
      this.removeWeekKeys(date);
    }
    if (remaining.length !== dates.length) {
      this.write('sheetDates', remaining);
    }
  }

  setFoodInfo(date: string, data: unknown): void {
    this.write(`foodInfo_${date}`, data);
  }

  getSheetLinks(date: string): StoredSheetLinks {
    return this.read<StoredSheetLinks>(`sheetLink_${date}`) ?? { main: null, days: [], menu: [] };
  }

  setAddedSheetLink(date: string, link: string, dayNames: string[], icons: Record<string, string[]>): void {
    const links = this.getSheetLinks(date);
    const selectedDays = new Set(dayNames);
    links.days = links.days
      .map(entry => ({ ...entry, days: entry.days.filter(day => !selectedDays.has(day)) }))
      .filter((entry) => entry.days.length > 0);
    links.days.push({ url: link, icons, days: dayNames, mode: 'replace' });
    this.write(`sheetLink_${date}`, links);
  }

  setAddedFoodLink(date: string, link: string, dayName: string, icons: Record<string, string[]>): void {
    const links = this.getSheetLinks(date);
    links.days.push({ url: link, icons, days: [dayName], mode: 'add' });
    this.write(`sheetLink_${date}`, links);
  }

  addMenuLink(date: string, link: string): void {
    const links = this.getSheetLinks(date);
    if (!links.menu.includes(link)) links.menu.push(link);
    this.write(`sheetLink_${date}`, links);
  }

  getDayIcons(date: string): Record<string, string[]> {
    const links = this.getSheetLinks(date);
    const icons = { ...links.main?.icons };
    for (const source of links.days) {
      for (const day of source.days) {
        icons[day] = source.mode === 'add'
          ? [...(icons[day] ?? []), ...(source.icons[day] ?? [])]
          : [...(source.icons[day] ?? [])];
      }
    }
    return icons;
  }

  setSheetLinks(date: string, links: StoredSheetLinks): void {
    this.write(`sheetLink_${date}`, links);
  }

  clearMealStatusDays(date: string, dayNames: string[]): void {
    const statuses = this.getMealStatuses(date);
    for (const employeeData of Object.values(statuses)) {
      for (const day of dayNames) {
        delete employeeData[day];
      }
    }
    this.setMealStatuses(date, statuses);
  }

  private read<T>(key: string): T | null {
    try {
      const value = localStorage.getItem(key);
      return value ? (JSON.parse(value) as T) : null;
    } catch {
      return null;
    }
  }

  private write(key: string, value: unknown): void {
    localStorage.setItem(key, JSON.stringify(value));
  }

  private removeWeekKeys(date: string): void {
    for (const key of [
      `eaten_${date}`,
      `sheetData_${date}`,
      `sheetLink_${date}`,
      `foodInfo_${date}`,
    ]) {
      localStorage.removeItem(key);
    }
  }
}
