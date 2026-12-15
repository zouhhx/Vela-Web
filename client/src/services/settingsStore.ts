import {
  type AppearanceMode,
  DEFAULT_WEB_CRUISE_SETTINGS,
  type WebCruiseSettings,
} from '../domain/cruiseUiState';
import { DEFAULT_ACCEL_VOICE, normalizeAccelVoice } from './accelVoice';

export const THRESHOLD_OPTIONS = [0, 5, 10, 15, 20] as const;

export interface WebAppSettings extends WebCruiseSettings {
  customServerAk: string;
  customBrowserMapAk: string;
  mapTrafficEnabled: boolean;
  accelVoiceEnabled: boolean;
  accelVoiceId: string;
  accelAssistEnabled: boolean;
}

export const DEFAULT_WEB_APP_SETTINGS: WebAppSettings = {
  ...DEFAULT_WEB_CRUISE_SETTINGS,
  customServerAk: '',
  customBrowserMapAk: '',
  mapTrafficEnabled: false,
  accelVoiceEnabled: true,
  accelVoiceId: DEFAULT_ACCEL_VOICE,
  accelAssistEnabled: false,
};

const STORAGE_KEY = 'velora_web_settings_v1';

function isValidThreshold(v: unknown): v is number {
  return typeof v === 'number' && (THRESHOLD_OPTIONS as readonly number[]).includes(v);
}

function isValidAppearance(v: unknown): v is AppearanceMode {
  return v === 'system' || v === 'light' || v === 'dark';
}

export function loadSettings(): WebAppSettings {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_WEB_APP_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<WebAppSettings>;
    return {
      thresholdPct: isValidThreshold(parsed.thresholdPct)
        ? parsed.thresholdPct
        : DEFAULT_WEB_APP_SETTINGS.thresholdPct,
      keepScreenOn:
        typeof parsed.keepScreenOn === 'boolean'
          ? parsed.keepScreenOn
          : DEFAULT_WEB_APP_SETTINGS.keepScreenOn,
      appearanceMode: isValidAppearance(parsed.appearanceMode)
        ? parsed.appearanceMode
        : DEFAULT_WEB_APP_SETTINGS.appearanceMode,
      customServerAk:
        typeof parsed.customServerAk === 'string' ? parsed.customServerAk.trim() : '',
      customBrowserMapAk:
        typeof parsed.customBrowserMapAk === 'string' ? parsed.customBrowserMapAk.trim() : '',
      mapTrafficEnabled:
        typeof parsed.mapTrafficEnabled === 'boolean'
          ? parsed.mapTrafficEnabled
          : DEFAULT_WEB_APP_SETTINGS.mapTrafficEnabled,
      accelVoiceEnabled:
        typeof parsed.accelVoiceEnabled === 'boolean'
          ? parsed.accelVoiceEnabled
          : DEFAULT_WEB_APP_SETTINGS.accelVoiceEnabled,
      accelVoiceId: normalizeAccelVoice(parsed.accelVoiceId),
      accelAssistEnabled:
        typeof parsed.accelAssistEnabled === 'boolean'
          ? parsed.accelAssistEnabled
          : DEFAULT_WEB_APP_SETTINGS.accelAssistEnabled,
    };
  } catch {
    return { ...DEFAULT_WEB_APP_SETTINGS };
  }
}

export function saveSettings(settings: WebAppSettings): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota / private browsing failures
  }
}

export function maskSecret(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return '';
  if (trimmed.length <= 6) return '••••••';
  return `${trimmed.slice(0, 3)}••••${trimmed.slice(-3)}`;
}

export function resolveDarkTheme(mode: AppearanceMode, systemDark: boolean): boolean {
  if (mode === 'dark') return true;
  if (mode === 'light') return false;
  return systemDark;
}
