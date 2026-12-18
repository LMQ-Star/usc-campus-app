import { Capacitor } from '@capacitor/core';
import { CapacitorUpdater } from '@capgo/capacitor-updater';

export const OTA_MANIFEST_URL = 'https://lmq-star.github.io/usc-campus-app/update.json';
export const LOCAL_VERSION_KEY = 'usc_ota_applied_version';
export const BUILTIN_VERSION = '1.0.0';

/** Compare two dot-separated version strings (`a > b` -> `> 0`, `a === b` -> `0`, `a < b` -> `< 0`). */
export function compareSemver(a: string, b: string): number {
  const pa = a.replace(/^v/i, '').split('.').map((n) => Number(n) || 0);
  const pb = b.replace(/^v/i, '').split('.').map((n) => Number(n) || 0);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff > 0 ? 1 : -1;
  }
  return 0;
}

/** Return the active app bundle version (higher of built-in version and last applied OTA version). */
export function getCurrentOtaVersion(): string {
  try {
    const saved = localStorage.getItem(LOCAL_VERSION_KEY);
    if (saved && compareSemver(saved, BUILTIN_VERSION) > 0) {
      return saved;
    }
  } catch {
    // Ignore storage access errors.
  }
  return BUILTIN_VERSION;
}

/** Tell CapacitorUpdater native plugin that the current JS bundle booted cleanly (prevents rollback). */
export async function notifyNativeAppReady(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await CapacitorUpdater.notifyAppReady();
  } catch {
    // Ignore outside native runtime.
  }
}

/** Check GitHub Pages `update.json` and hot-apply newer web bundles without re-signing iOS/Android. */
export async function checkAndApplyOtaUpdate(
  silent = false
): Promise<{ updated: boolean; version?: string; message: string }> {
  const current = getCurrentOtaVersion();
  try {
    const res = await fetch(`${OTA_MANIFEST_URL}?t=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) {
      return {
        updated: false,
        message: silent ? '' : `检查更新失败（HTTP ${res.status}）`,
      };
    }
    const remote = (await res.json()) as { version?: string; url?: string };
    const nextVer = remote.version?.trim() ?? '';
    const zipUrl = remote.url?.trim() ?? '';
    if (!nextVer || !zipUrl) {
      return {
        updated: false,
        message: silent ? '' : '更新清单格式无效',
      };
    }

    if (compareSemver(nextVer, current) <= 0) {
      return {
        updated: false,
        version: current,
        message: `已是最新版本 v${current}`,
      };
    }

    if (Capacitor.isNativePlatform()) {
      const bundle = await CapacitorUpdater.download({ url: zipUrl, version: nextVer });
      try {
        localStorage.setItem(LOCAL_VERSION_KEY, nextVer);
      } catch {
        // Ignore storage write errors.
      }
      await CapacitorUpdater.set(bundle);
      return {
        updated: true,
        version: nextVer,
        message: `已热更新至 v${nextVer}`,
      };
    }

    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      void navigator.serviceWorker
        .getRegistration()
        .then((reg) => reg?.update())
        .catch(() => {});
    }
    return {
      updated: true,
      version: nextVer,
      message: `发现新版本 v${nextVer}，刷新页面即可生效`,
    };
  } catch (err) {
    return {
      updated: false,
      message: silent
        ? ''
        : `检查更新异常：${err instanceof Error ? err.message : String(err)}`,
    };
  }
}
