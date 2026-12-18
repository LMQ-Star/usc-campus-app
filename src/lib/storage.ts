import { Preferences } from '@capacitor/preferences';
import type { AppState } from '../types';
import { DEFAULT_APP_STATE } from './defaults';
import {
  decryptVaultPayload,
  encryptVaultPayload,
  isEncryptedVault,
  sanitizeStateForPlainBackup,
} from './vault';

const STORAGE_KEY = 'usc_qiushi6_app_state_v1';
const IDB_NAME = 'usc_campus_idb_v1';
const IDB_STORE = 'kv';

function openKvDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(IDB_STORE)) {
        req.result.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IDB open failed'));
  });
}

async function idbGet(key: string): Promise<string | null> {
  try {
    const db = await openKvDb();
    return await new Promise((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(key);
      req.onsuccess = () => resolve(typeof req.result === 'string' ? req.result : null);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

async function idbSet(key: string, value: string): Promise<void> {
  try {
    const db = await openKvDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore IndexedDB unavailability in Node/private environments.
  }
}

function isLegacyDemoCourses(courses: unknown): boolean {
  if (!Array.isArray(courses) || courses.length === 0) return false;
  const first = courses[0] as Record<string, unknown> | undefined;
  return first?.id === 'c1' && first?.name === '无机化学' && first?.teacher === '王明远';
}

function mergeDefaults(parsed: Partial<AppState>): AppState {
  const ep = parsed.endpoints;
  const hasRealAuth = Boolean(ep?.life798?.token?.trim() || ep?.laundryToken?.trim());
  const stripLegacyDemo = !hasRealAuth && isLegacyDemoCourses(parsed.courses);
  const baseEndpoints = stripLegacyDemo
    ? DEFAULT_APP_STATE.endpoints
    : { ...DEFAULT_APP_STATE.endpoints, ...(ep ?? {}) };

  return {
    ...DEFAULT_APP_STATE,
    ...parsed,
    courses: stripLegacyDemo
      ? []
      : Array.isArray(parsed.courses)
        ? parsed.courses
        : DEFAULT_APP_STATE.courses,
    grades: stripLegacyDemo
      ? []
      : Array.isArray(parsed.grades)
        ? parsed.grades
        : DEFAULT_APP_STATE.grades,
    exams: stripLegacyDemo
      ? []
      : Array.isArray(parsed.exams)
        ? parsed.exams
        : DEFAULT_APP_STATE.exams,
    pickups: stripLegacyDemo
      ? []
      : Array.isArray(parsed.pickups)
        ? parsed.pickups
        : DEFAULT_APP_STATE.pickups,
    deadlines: stripLegacyDemo
      ? []
      : Array.isArray(parsed.deadlines)
        ? parsed.deadlines
        : DEFAULT_APP_STATE.deadlines,
    secondClass: stripLegacyDemo
      ? DEFAULT_APP_STATE.secondClass
      : Array.isArray(parsed.secondClass)
        ? parsed.secondClass
        : DEFAULT_APP_STATE.secondClass,
    electricityKwh: stripLegacyDemo
      ? 0
      : (parsed.electricityKwh ?? DEFAULT_APP_STATE.electricityKwh),
    electricityBalance: stripLegacyDemo
      ? 0
      : (parsed.electricityBalance ?? DEFAULT_APP_STATE.electricityBalance),
    life798Balance: stripLegacyDemo
      ? 0
      : (parsed.life798Balance ?? DEFAULT_APP_STATE.life798Balance),
    campusRun: stripLegacyDemo
      ? DEFAULT_APP_STATE.campusRun
      : { ...DEFAULT_APP_STATE.campusRun, ...(parsed.campusRun ?? {}) },
    activeLaundry: parsed.activeLaundry ?? null,
    activeWater: parsed.activeWater ?? null,
    endpoints: {
      ...baseEndpoints,
      proxyUrl:
        !ep?.proxyUrl?.trim() || ep.proxyUrl.includes('.workers.dev')
          ? DEFAULT_APP_STATE.endpoints.proxyUrl
          : ep.proxyUrl.trim(),
      dormRoom: stripLegacyDemo
        ? DEFAULT_APP_STATE.endpoints.dormRoom
        : ep?.dormRoom?.trim() || DEFAULT_APP_STATE.endpoints.dormRoom,
      laundryRoomFid: stripLegacyDemo
        ? DEFAULT_APP_STATE.endpoints.laundryRoomFid
        : ep?.laundryRoomFid?.trim() || DEFAULT_APP_STATE.endpoints.laundryRoomFid,
      life798: {
        ...DEFAULT_APP_STATE.endpoints.life798,
        ...(ep?.life798 ?? {}),
      },
    },
  };
}

/** Check whether stored state is currently encrypted and requires unlocking. */
export function isStorageLocked(): boolean {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return Boolean(raw && isEncryptedVault(raw));
  } catch {
    return false;
  }
}

/** Check whether browser localStorage currently holds saved state. */
export function hasLocalAppState(): boolean {
  try {
    return Boolean(localStorage.getItem(STORAGE_KEY));
  } catch {
    return false;
  }
}

/** Hydrate state from Capacitor native Preferences or IndexedDB when localStorage is cleared. */
export async function hydrateAppStateFromNative(): Promise<{
  state: AppState | null;
  locked: boolean;
}> {
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
      void navigator.storage.persist().catch(() => {});
    }
    if (hasLocalAppState()) {
      return { state: null, locked: isStorageLocked() };
    }
    let value: string | null = null;
    try {
      const res = await Preferences.get({ key: STORAGE_KEY });
      value = res.value;
    } catch {
      value = null;
    }
    if (!value) {
      value = await idbGet(STORAGE_KEY);
    }
    if (!value) return { state: null, locked: false };
    if (isEncryptedVault(value)) {
      try {
        localStorage.setItem(STORAGE_KEY, value);
      } catch {
        // Ignore storage quota errors.
      }
      return { state: null, locked: true };
    }
    const parsed = JSON.parse(value) as Partial<AppState>;
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.courses)) {
      return { state: null, locked: false };
    }
    const hydrated = mergeDefaults(parsed);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(hydrated));
    } catch {
      // Ignore storage quota errors.
    }
    return { state: hydrated, locked: false };
  } catch {
    return { state: null, locked: false };
  }
}

/** Load state synchronously from localStorage so first paint has zero flicker. */
export function loadAppState(): AppState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw || isEncryptedVault(raw)) return DEFAULT_APP_STATE;
    return mergeDefaults(JSON.parse(raw) as Partial<AppState>);
  } catch {
    return DEFAULT_APP_STATE;
  }
}

async function writeRawStorage(raw: string): Promise<void> {
  try {
    localStorage.setItem(STORAGE_KEY, raw);
  } catch {
    // Ignore storage quota errors in restricted webviews.
  }
  await idbSet(STORAGE_KEY, raw);
  try {
    await Preferences.set({ key: STORAGE_KEY, value: raw });
  } catch {
    // Preferences plugin is a no-op outside native/browser contexts.
  }
}

/** Persist plaintext state to both localStorage and Capacitor native Preferences. */
export async function saveAppState(state: AppState): Promise<void> {
  await writeRawStorage(JSON.stringify(state));
}

/** Encrypt and persist state using PBKDF2-SHA256 + AES-256-GCM. */
export async function saveEncryptedAppState(
  state: AppState,
  passphrase: string
): Promise<void> {
  const envelope = await encryptVaultPayload(JSON.stringify(state), passphrase);
  await writeRawStorage(JSON.stringify(envelope));
}

/** Decrypt and restore locally locked state with the user passphrase. */
export async function unlockAppState(passphrase: string): Promise<AppState> {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(STORAGE_KEY);
  } catch {
    raw = null;
  }
  if (!raw) {
    try {
      const res = await Preferences.get({ key: STORAGE_KEY });
      raw = res.value;
    } catch {
      raw = null;
    }
  }
  if (!raw) {
    raw = await idbGet(STORAGE_KEY);
  }
  if (!raw || !isEncryptedVault(raw)) {
    throw new Error('当前本地存储未开启加密保险箱');
  }
  const plaintext = await decryptVaultPayload(raw, passphrase);
  return importBackupJson(plaintext);
}

/** Export sanitized JSON string (strips account tokens/phone/UID) for safe sharing. */
export function exportBackupJson(state: AppState): string {
  return JSON.stringify(sanitizeStateForPlainBackup(state), null, 2);
}

/** Export full encrypted state (including tokens) using a backup passphrase. */
export async function exportEncryptedBackupJson(
  state: AppState,
  passphrase: string
): Promise<string> {
  const envelope = await encryptVaultPayload(JSON.stringify(state), passphrase);
  return JSON.stringify(envelope, null, 2);
}

/** Validate and import backup JSON string (auto-detects encrypted vault envelopes). */
export function importBackupJson(raw: string): AppState {
  const parsed = JSON.parse(raw) as Partial<AppState>;
  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.courses)) {
    throw new Error('备份文件格式无效：缺少课表数据');
  }
  return mergeDefaults(parsed);
}

/** Import either an encrypted backup envelope or a plain JSON backup. */
export async function importEncryptedBackupJson(
  raw: string,
  passphrase?: string
): Promise<AppState> {
  if (isEncryptedVault(raw)) {
    if (!passphrase) {
      throw new Error('检测到加密备份，请先输入口令后再导入');
    }
    const plaintext = await decryptVaultPayload(raw, passphrase);
    return importBackupJson(plaintext);
  }
  return importBackupJson(raw);
}
