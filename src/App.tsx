import { useCallback, useEffect, useState } from 'react';
import { CalendarDays, Compass, GraduationCap, Home } from 'lucide-react';
import type { AppState } from './types';
import {
  hasLocalAppState,
  hydrateAppStateFromNative,
  loadAppState,
  saveAppState,
} from './lib/storage';
import { checkAndApplyOtaUpdate, notifyNativeAppReady } from './lib/ota';
import { HomeTab } from './components/HomeTab';
import { ScheduleTab } from './components/ScheduleTab';
import { StudyTab } from './components/StudyTab';
import { CampusTab } from './components/CampusTab';

type TabKey = 'home' | 'schedule' | 'study' | 'campus';

export function App() {
  const [state, setState] = useState<AppState>(() => loadAppState());
  const [activeTab, setActiveTab] = useState<TabKey>('home');
  const [focusConfig, setFocusConfig] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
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
    void hydrateAppStateFromNative().then((restored) => {
      if (active && restored) {
        setState(restored);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 3200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const handleUpdateState = useCallback((updater: (prev: AppState) => AppState) => {
    setState((prev) => {
      const next = updater(prev);
      void saveAppState(next);
      return next;
    });
  }, []);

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
        />
      )}
      {activeTab === 'schedule' && (
        <ScheduleTab state={state} onUpdateState={handleUpdateState} onToast={showToast} />
      )}
      {activeTab === 'study' && (
        <StudyTab state={state} onUpdateState={handleUpdateState} onToast={showToast} />
      )}
      {activeTab === 'campus' && (
        <CampusTab
          state={state}
          onUpdateState={handleUpdateState}
          onToast={showToast}
          focusConfig={focusConfig}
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
