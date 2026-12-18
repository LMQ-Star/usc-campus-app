import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { CalendarDays, Compass, GraduationCap, Home, Lock } from 'lucide-react';
import type { AppState } from './types';
import { DEFAULT_APP_STATE } from './lib/defaults';
import {
  hasLocalAppState,
  hydrateAppStateFromNative,
  isStorageLocked,
  loadAppState,
  saveAppState,
  saveEncryptedAppState,
  unlockAppState,
} from './lib/storage';
import { checkAndApplyOtaUpdate, notifyNativeAppReady } from './lib/ota';
import { HomeTab } from './components/HomeTab';
import { ScheduleTab } from './components/ScheduleTab';
import { StudyTab } from './components/StudyTab';
import { CampusTab } from './components/CampusTab';

type TabKey = 'home' | 'schedule' | 'study' | 'campus';

export function App() {
  const [locked, setLocked] = useState<boolean>(() => isStorageLocked());
  const [vaultPassphrase, setVaultPassphrase] = useState<string | null>(null);
  const [unlockInput, setUnlockInput] = useState('');
  const [unlockBusy, setUnlockBusy] = useState(false);
  const [state, setState] = useState<AppState>(() => loadAppState());
  const [activeTab, setActiveTab] = useState<TabKey>('home');
  const [focusConfig, setFocusConfig] = useState(false);
  const [openJwzxSync, setOpenJwzxSync] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const hiddenAtRef = useRef<number | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
  }, []);

  const handleJumpToJwzx = useCallback(() => {
    setOpenJwzxSync(true);
    setActiveTab('schedule');
  }, []);

  useEffect(() => {
    void notifyNativeAppReady();
    void checkAndApplyOtaUpdate(true).then((res) => {
      if (res.updated && res.message) {
        setToast(res.message);
      }
    });
  }, []);

  useEffect(() => {
    if (hasLocalAppState()) return;
    let active = true;
    void hydrateAppStateFromNative().then((res) => {
      if (!active) return;
      if (res.locked) {
        setLocked(true);
      } else if (res.state) {
        setState(res.state);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    function handleVisibilityChange() {
      if (document.visibilityState === 'hidden') {
        hiddenAtRef.current = Date.now();
        return;
      }
      const hiddenAt = hiddenAtRef.current;
      hiddenAtRef.current = null;
      if (
        hiddenAt !== null &&
        Date.now() - hiddenAt > 30 * 60_000 &&
        (vaultPassphrase !== null || isStorageLocked())
      ) {
        setVaultPassphrase(null);
        setUnlockInput('');
        setState(DEFAULT_APP_STATE);
        setLocked(true);
      }
    }
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [vaultPassphrase]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 3200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const handleUpdateState = useCallback(
    (updater: (prev: AppState) => AppState) => {
      setState((prev) => {
        const next = updater(prev);
        if (vaultPassphrase) {
          void saveEncryptedAppState(next, vaultPassphrase);
        } else if (!isStorageLocked()) {
          void saveAppState(next);
        }
        return next;
      });
    },
    [vaultPassphrase]
  );

  useEffect(() => {
    if (locked || typeof window === 'undefined') return;
    const rawHash = window.location.hash.replace(/^#/, '');
    if (!rawHash || !rawHash.includes('proxy=')) return;
    const params = new URLSearchParams(rawHash);
    const proxy = params.get('proxy')?.trim().replace(/\/$/, '') ?? '';
    const pkey = params.get('pkey')?.trim() ?? '';
    if (!proxy) return;
    let parsed: URL;
    try {
      parsed = new URL(proxy);
    } catch {
      return;
    }
    const isSafe =
      parsed.protocol === 'https:' ||
      /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(parsed.origin);
    if (!isSafe) return;
    handleUpdateState((prev) => ({
      ...prev,
      endpoints: {
        ...prev.endpoints,
        proxyUrl: proxy,
        proxyKey: pkey || prev.endpoints.proxyKey,
      },
    }));
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
    showToast('已自动配置网页端转发代理');
  }, [locked, handleUpdateState, showToast]);

  const handleEnableVault = useCallback(
    async (passphrase: string) => {
      const clean = passphrase.trim();
      if (clean.length < 4) {
        showToast('隐私口令至少需要 4 位字符');
        return;
      }
      await saveEncryptedAppState(state, clean);
      setVaultPassphrase(clean);
      showToast('已开启 AES-256 保险箱（切后台 30 分钟自动锁定）');
    },
    [state, showToast]
  );

  const handleDisableVault = useCallback(async () => {
    await saveAppState(state);
    setVaultPassphrase(null);
    showToast('已关闭本地加密锁，恢复普通本地存储');
  }, [state, showToast]);

  const handleLockNow = useCallback(() => {
    if (!vaultPassphrase) return;
    setVaultPassphrase(null);
    setUnlockInput('');
    setState(DEFAULT_APP_STATE);
    setLocked(true);
  }, [vaultPassphrase]);

  async function handleUnlock(e: FormEvent) {
    e.preventDefault();
    const clean = unlockInput.trim();
    if (!clean) {
      showToast('请输入解锁口令');
      return;
    }
    setUnlockBusy(true);
    try {
      const decrypted = await unlockAppState(clean);
      setState(decrypted);
      setVaultPassphrase(clean);
      setUnlockInput('');
      setLocked(false);
      showToast('隐私保险箱已解锁');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '口令错误，无法解密');
    } finally {
      setUnlockBusy(false);
    }
  }

  if (locked) {
    return (
      <div className="app-shell">
        {toast && <div className="toast">{toast}</div>}
        <div className="page" style={{ paddingTop: 56 }}>
          <div className="card" style={{ padding: 20 }}>
            <div className="row" style={{ marginBottom: 10 }}>
              <span className="badge">
                <Lock size={13} /> AES-256 加密保护
              </span>
            </div>
            <h2 style={{ margin: '4px 0 6px', fontSize: 22 }}>保险箱已锁定</h2>
            <p className="muted" style={{ margin: '0 0 14px' }}>
              请输入隐私口令以解锁本地课表与账号凭据。
            </p>
            <form onSubmit={(e) => void handleUnlock(e)} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <input
                className="input"
                type="password"
                autoFocus
                placeholder="输入隐私口令..."
                value={unlockInput}
                onChange={(e) => setUnlockInput(e.target.value)}
              />
              <button type="submit" className="btn btn-primary" disabled={unlockBusy}>
                {unlockBusy ? '正在解密...' : '立即解锁'}
              </button>
            </form>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="app-shell">
      {toast && <div className="toast">{toast}</div>}

      {activeTab === 'home' && (
        <HomeTab
          state={state}
          onUpdateState={handleUpdateState}
          onToast={showToast}
          onJumpToConfig={() => {
            setFocusConfig(true);
            setActiveTab('campus');
          }}
          onJumpToJwzx={handleJumpToJwzx}
        />
      )}
      {activeTab === 'schedule' && (
        <ScheduleTab
          state={state}
          onUpdateState={handleUpdateState}
          onToast={showToast}
          autoOpenSync={openJwzxSync}
          onClearAutoSync={() => setOpenJwzxSync(false)}
        />
      )}
      {activeTab === 'study' && (
        <StudyTab
          state={state}
          onUpdateState={handleUpdateState}
          onToast={showToast}
          onJumpToJwzx={handleJumpToJwzx}
        />
      )}
      {activeTab === 'campus' && (
        <CampusTab
          state={state}
          onUpdateState={handleUpdateState}
          onToast={showToast}
          focusConfig={focusConfig}
          vaultEnabled={Boolean(vaultPassphrase)}
          onEnableVault={handleEnableVault}
          onDisableVault={handleDisableVault}
          onLockNow={handleLockNow}
        />
      )}

      <nav className="tab-bar" aria-label="主导航">
        <button
          type="button"
          className={`tab-btn ${activeTab === 'home' ? 'active' : ''}`}
          onClick={() => setActiveTab('home')}
        >
          <Home size={20} />
          <span>今日</span>
        </button>
        <button
          type="button"
          className={`tab-btn ${activeTab === 'schedule' ? 'active' : ''}`}
          onClick={() => setActiveTab('schedule')}
        >
          <CalendarDays size={20} />
          <span>课表</span>
        </button>
        <button
          type="button"
          className={`tab-btn ${activeTab === 'study' ? 'active' : ''}`}
          onClick={() => setActiveTab('study')}
        >
          <GraduationCap size={20} />
          <span>学业</span>
        </button>
        <button
          type="button"
          className={`tab-btn ${activeTab === 'campus' ? 'active' : ''}`}
          onClick={() => {
            setFocusConfig(false);
            setActiveTab('campus');
          }}
        >
          <Compass size={20} />
          <span>校园</span>
        </button>
      </nav>
    </div>
  );
}

export default App;
