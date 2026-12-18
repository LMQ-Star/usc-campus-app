import { Preferences } from '@capacitor/preferences';
import type { AppState } from '../types';
import { DEFAULT_APP_STATE } from './defaults';

const STORAGE_KEY = 'usc_qiushi6_app_state_v1';

function mergeDefaults(parsed: Partial<AppState>): AppState {
  return {
    ...DEFAULT_APP_STATE,
    ...parsed,
    exams: Array.isArray(parsed.exams) ? parsed.exams : DEFAULT_APP_STATE.exams,
    campusRun: {
      ...DEFAULT_APP_STATE.campusRun,
      ...(parsed.campusRun ?? {}),
    },
    activeLaundry: parsed.activeLaundry ?? null,
    activeWater: parsed.activeWater ?? null,
    endpoints: {
      ...DEFAULT_APP_STATE.endpoints,
      ...(parsed.endpoints ?? {}),
      life798: {
        ...DEFAULT_APP_STATE.endpoints.life798,
        ...(parsed.endpoints?.life798 ?? {}),
      },
    },
  };
}

/** Check whether browser localStorage currently holds saved state. */
export function hasLocalAppState(): boolean {
  try {
    return Boolean(localStorage.getItem(STORAGE_KEY));
  } catch {
    return false;
  }
}

/** Hydrate state from Capacitor native Preferences when localStorage is cleared on iOS/Android. */
export async function hydrateAppStateFromNative(): Promise<AppState | null> {
  try {
    const { value } = await Preferences.get({ key: STORAGE_KEY });
    if (!value || hasLocalAppState()) return null;
    const parsed = JSON.parse(value) as Partial<AppState>;
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.courses)) {
      return null;
    }
    const hydrated = mergeDefaults(parsed);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(hydrated));
    } catch {
      // Ignore storage quota errors.
    }
    return hydrated;
  } catch {
    return null;
  }
}

/** Load state synchronously from localStorage so first paint has zero flicker. */
export function loadAppState(): AppState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_APP_STATE;
    return mergeDefaults(JSON.parse(raw) as Partial<AppState>);
  } catch {
    return DEFAULT_APP_STATE;
  }
}

/** Persist state to both localStorage and Capacitor native Preferences. */
export async function saveAppState(state: AppState): Promise<void> {
  const raw = JSON.stringify(state);
  try {
    localStorage.setItem(STORAGE_KEY, raw);
  } catch {
    // Ignore storage quota errors in restricted webviews.
  }
  try {
    await Preferences.set({ key: STORAGE_KEY, value: raw });
  } catch {
    // Preferences plugin is a no-op outside native/browser contexts.
  }
}

/** Export complete user state as formatted JSON string for cross-device or anti-resign backup. */
export function exportBackupJson(state: AppState): string {
  return JSON.stringify(state, null, 2);
}

/** Validate and import backup JSON string. */
export function importBackupJson(raw: string): AppState {
  const parsed = JSON.parse(raw) as Partial<AppState>;
  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.courses)) {
    throw new Error('备份文件格式无效：缺少课表数据');
  }
  return mergeDefaults(parsed);
}
