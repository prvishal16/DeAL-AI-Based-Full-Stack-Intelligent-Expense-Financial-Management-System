import { useLiveQuery } from 'dexie-react-hooks';
import { createContext, useContext, useEffect, useMemo, type ReactNode } from 'react';
import { db } from '../db/db';
import { DEFAULT_SETTINGS } from '../db/seed';
import type { AppSettings, ThemeMode } from '../types';
import { saveSettingsPatch } from '../lib/actions';
import { setCurrencyFormatMode } from '../lib/money';
import { setDateFormatMode, setTimeZoneMode, setWeekStartMode } from '../lib/dates';
interface SettingsContextValue {
  settings: AppSettings;
  loading: boolean;
  rates: Record<string, number>;
  rateFor: (currency: string) => number;
  update: (patch: Partial<Omit<AppSettings, 'id'>>) => Promise<void>;
  setTheme: (theme: ThemeMode) => Promise<void>;
}
const SettingsContext = createContext<SettingsContextValue | null>(null);
function applyTheme(theme: ThemeMode): void {
  const dark = theme === 'dark' || theme === 'system' && window.matchMedia?.('(prefers-color-scheme: dark)').matches;
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
  try {
    localStorage.setItem('kk-theme', theme);
  } catch {
    // Theme persistence in IndexedDB still works when localStorage is blocked.
  }
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', dark ? '#0b1512' : '#12594e');
}
export function SettingsProvider({
  children
}: {
  children: ReactNode;
}) {
  const stored = useLiveQuery(() => db.settings.get('app'), []);
  const settings = stored ? {
    ...DEFAULT_SETTINGS,
    ...stored
  } : DEFAULT_SETTINGS;
  const rateRows = useLiveQuery(() => db.rates.toArray(), []);
  const loading = stored === undefined;
  useEffect(() => {
    setCurrencyFormatMode(settings.currencyFormat === 'international' ? 'international' : 'locale');
  }, [settings.currencyFormat]);
  useEffect(() => {
    setDateFormatMode(settings.dateFormat === 'dmy' || settings.dateFormat === 'mdy' || settings.dateFormat === 'iso' ? settings.dateFormat : 'locale');
  }, [settings.dateFormat]);
  useEffect(() => {
    setWeekStartMode(settings.weekStartsOn === 'sunday' ? 'sunday' : 'monday');
  }, [settings.weekStartsOn]);
  useEffect(() => {
    setTimeZoneMode(settings.timeZone || 'Europe/Berlin');
  }, [settings.timeZone]);
  useEffect(() => {
    applyTheme(settings.theme);
    if (settings.theme !== 'system') return;
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const listener = () => applyTheme('system');
    media.addEventListener?.('change', listener);
    return () => media.removeEventListener?.('change', listener);
  }, [settings.theme]);
  const rates = useMemo(() => {
    const map: Record<string, number> = {
      EUR: 1
    };
    for (const row of rateRows ?? []) {
      if (Number.isFinite(row.rate) && row.rate > 0) map[row.currency] = row.rate;
    }
    return map;
  }, [rateRows]);
  const value = useMemo<SettingsContextValue>(() => ({
    settings,
    loading,
    rates,
    rateFor: (currency: string) => currency === 'EUR' ? 1 : rates[currency] ?? 0,
    update: async patch => {
      await saveSettingsPatch(patch);
    },
    setTheme: async theme => {
      applyTheme(theme);
      await saveSettingsPatch({
        theme
      });
    }
  }), [settings, loading, rates]);
  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>;
}
export function useSettings(): SettingsContextValue {
  const value = useContext(SettingsContext);
  if (!value) throw new Error('useSettings must be used inside SettingsProvider.');
  return value;
}