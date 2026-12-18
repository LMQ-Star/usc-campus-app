import { useEffect, useRef, useState } from 'react';
import {
  Bell,
  BookOpen,
  CalendarClock,
  Droplets,
  FlaskConical,
  Package,
  RefreshCw,
  Timer,
  Zap,
} from 'lucide-react';
import type { AppState, Course, LaundryMachine, Life798Device } from '../types';
import {
  SECTION_TIMES,
  calculateCurrentWeek,
  daysUntilExam,
  extractPickupCodes,
  formatCountdown,
  getLabChecklist,
  getNextUpcomingClass,
  getSmartHomeSchedule,
  isLabCourse,
} from '../lib/pharmacy';
import {
  fetchLife798Devices,
  fetchLife798Wallet,
  getLife798CaptchaUrl,
  loginHyxs,
  loginLife798,
  queryDormElectricity,
  queryLaundryStatus,
  sendHyxsSmsCode,
  sendLife798SmsCode,
  toggleLife798Water,
} from '../lib/services';
import { QIUSHI6_LAUNDRY_ROOMS } from '../lib/defaults';
import { scheduleLocalReminder } from '../lib/notify';

interface HomeTabProps {
  state: AppState;
  onUpdateState: (updater: (prev: AppState) => AppState) => void;
  onToast: (msg: string) => void;
  onJumpToConfig: () => void;
  onJumpToJwzx: () => void;
}

const WEEKDAY_NAMES = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];

function formatMMSS(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mm = String(Math.floor(safe / 60)).padStart(2, '0');
  const ss = String(safe % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

export function HomeTab({
  state,
  onUpdateState,
  onToast,
  onJumpToConfig,
  onJumpToJwzx,
}: HomeTabProps) {
  const [forceTomorrow, setForceTomorrow] = useState<boolean | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [laundryMachines, setLaundryMachines] = useState<LaundryMachine[]>([]);
  const [smsDraft, setSmsDraft] = useState('');
  const [editingElec, setEditingElec] = useState(false);
  const [kwhInput, setKwhInput] = useState(String(state.electricityKwh));
  const [showLifeModal, setShowLifeModal] = useState(false);
  const [lifePhone, setLifePhone] = useState(state.endpoints.life798.phone);
  const [lifeCaptcha, setLifeCaptcha] = useState('');
  const [lifeSms, setLifeSms] = useState('');
  const [captchaSeed, setCaptchaSeed] = useState(() => Math.random());
  const [lifeDevices, setLifeDevices] = useState<Life798Device[]>([]);
  const [lifeBusy, setLifeBusy] = useState(false);
  const [showHyxsModal, setShowHyxsModal] = useState(false);
  const [hyxsPhone, setHyxsPhone] = useState('');
  const [hyxsCode, setHyxsCode] = useState('');
  const [hyxsBusy, setHyxsBusy] = useState(false);

  const waterRunning = Boolean(state.activeWater);
  const waterElapsedSec = state.activeWater
    ? Math.max(0, Math.floor((nowMs - state.activeWater.startedAt) / 1000))
    : 0;
  const laundryLabel = state.activeLaundry?.label ?? '';
  const laundryRemainSec = state.activeLaundry
    ? Math.max(0, Math.ceil((state.activeLaundry.endAt - nowMs) / 1000))
    : 0;

  useEffect(() => {
    const fastTick = Boolean(state.activeWater || state.activeLaundry);
    const minuteTick =
      !fastTick &&
      (state.courses.length > 0 || state.deadlines.some((d) => !d.done && Boolean(d.dueAtMs)));
    if (!fastTick && !minuteTick) return;
    setNowMs(Date.now());
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, fastTick ? 1000 : 60_000);
    return () => window.clearInterval(timer);
  }, [state.activeWater, state.activeLaundry, state.courses.length, state.deadlines]);

  const hasAutoRefreshedRef = useRef(false);
  useEffect(() => {
    if (hasAutoRefreshedRef.current) return;
    if (!state.endpoints.life798.token && !state.endpoints.laundryToken) return;
    hasAutoRefreshedRef.current = true;
    if (state.endpoints.life798.token) {
      void fetchLife798Wallet(state.endpoints).then((res) => {
        if (res.ok && res.data) {
          onUpdateState((prev) => ({ ...prev, life798Balance: res.data!.balance }));
        }
      });
    }
    if (state.endpoints.laundryToken) {
      void queryLaundryStatus(state.endpoints).then((res) => {
        if (res.ok && res.data) {
          setLaundryMachines(res.data);
        }
      });
    }
  }, [state.endpoints, onUpdateState]);

  useEffect(() => {
    if (state.activeLaundry && laundryRemainSec === 0) {
      const doneLabel = state.activeLaundry.label;
      onUpdateState((prev) => ({ ...prev, activeLaundry: null }));
      onToast(`${doneLabel}已完成，快去求是园6栋洗衣房拿衣服！`);
    }
  }, [state.activeLaundry, laundryRemainSec, onUpdateState, onToast]);

  const smartSchedule = getSmartHomeSchedule(
    state.courses,
    state.currentWeek,
    new Date(nowMs),
    forceTomorrow
  );
  const dayCourses: Course[] = smartSchedule.courses;
  const displayWeekday = smartSchedule.weekday;
  const displayWeek = smartSchedule.week;
  const showingTomorrow = smartSchedule.isTomorrow;

  const labCoursesToday = dayCourses.filter((c) => isLabCourse(c.name));
  const pendingPickups = state.pickups.filter((p) => !p.picked);
  const pendingDeadlines = state.deadlines.filter((d) => !d.done).slice(0, 3);
  const hasElecData = state.electricityKwh > 0 || state.electricityBalance > 0;
  const lowPower = hasElecData && state.electricityKwh < 15;
  const nextExam = state.exams
    .map((exam) => ({ exam, days: daysUntilExam(exam.date, new Date(nowMs)) }))
    .filter((item) => item.days >= 0 && item.days <= 30)
    .sort((a, b) => a.days - b.days)[0];
  const nextClass = getNextUpcomingClass(state.courses, state.currentWeek, new Date(nowMs));
  const urgentDeadlines = state.deadlines
    .filter((d) => !d.done && d.dueAtMs && formatCountdown(d.dueAtMs, nowMs).urgent)
    .sort((a, b) => (a.dueAtMs ?? Infinity) - (b.dueAtMs ?? Infinity))
    .slice(0, 3);
  const urgentExams = state.exams
    .map((exam) => ({ exam, days: daysUntilExam(exam.date, new Date(nowMs)) }))
    .filter((item) => item.days >= 0 && item.days <= 7)
    .sort((a, b) => a.days - b.days)
    .slice(0, 2);

  function openWeChatMiniProgram(name: string) {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(name).catch(() => {});
    }
    onToast(`已复制「${name}」，正在打开微信`);
    window.location.href = 'weixin://';
  }

  function openWeChatScan() {
    onToast('正在打开微信扫一扫');
    window.location.href = 'weixin://scanqrcode';
  }

  async function handleToggleWater() {
    const nextAction = waterRunning ? 'stop' : 'start';
    const res = await toggleLife798Water(state.endpoints, nextAction);
    if (nextAction === 'start') {
      const startedAt = Date.now();
      setNowMs(startedAt);
      onUpdateState((prev) => ({ ...prev, activeWater: { startedAt } }));
      onToast(res.ok ? res.message : `本地计时已开启（${res.message}）`);
    } else {
      const elapsedSec = state.activeWater
        ? Math.max(0, Math.floor((Date.now() - state.activeWater.startedAt) / 1000))
        : 0;
      onUpdateState((prev) => ({ ...prev, activeWater: null }));
      if (res.ok) {
        const wallet = await fetchLife798Wallet(state.endpoints);
        if (wallet.ok && wallet.data) {
          onUpdateState((prev) => ({ ...prev, life798Balance: wallet.data!.balance }));
        }
        onToast(`${res.message} · 本次 ${formatMMSS(elapsedSec)}`);
      } else {
        const estCost = Number(((elapsedSec / 10) * 0.02).toFixed(2));
        onUpdateState((prev) => ({
          ...prev,
          life798Balance: Number(Math.max(0, prev.life798Balance - estCost).toFixed(2)),
        }));
        onToast(`已结束计时 ${formatMMSS(elapsedSec)}，估算消费 ¥${estCost}`);
      }
    }
  }

  async function handleRefreshLifeWallet() {
    const res = await fetchLife798Wallet(state.endpoints);
    if (res.ok && res.data) {
      onUpdateState((prev) => ({ ...prev, life798Balance: res.data!.balance }));
    }
    onToast(res.message);
  }

  async function handleSendLifeSms() {
    setLifeBusy(true);
    const res = await sendLife798SmsCode(
      state.endpoints.life798.gateway,
      lifePhone,
      lifeCaptcha,
      captchaSeed,
      state.endpoints.proxyUrl,
      state.endpoints.proxyKey
    );
    setLifeBusy(false);
    if (!res.ok) setCaptchaSeed(Math.random());
    onToast(res.message);
  }

  async function handleLoginLife798() {
    setLifeBusy(true);
    const res = await loginLife798(
      state.endpoints.life798.gateway,
      lifePhone,
      lifeSms,
      state.endpoints.proxyUrl,
      state.endpoints.proxyKey
    );
    if (!res.ok || !res.data) {
      setLifeBusy(false);
      onToast(res.message);
      return;
    }
    const nextConfig = {
      ...state.endpoints,
      life798: {
        ...state.endpoints.life798,
        token: res.data.token,
        uid: res.data.uid,
        phone: lifePhone.trim(),
      },
    };
    onUpdateState((prev) => ({ ...prev, endpoints: nextConfig }));
    setLifeCaptcha('');
    setLifeSms('');
    const [devRes, walletRes] = await Promise.all([
      fetchLife798Devices(nextConfig),
      fetchLife798Wallet(nextConfig),
    ]);
    setLifeBusy(false);
    if (devRes.ok && devRes.data) {
      setLifeDevices(devRes.data);
      if (devRes.data.length === 1) {
        onUpdateState((prev) => ({
          ...prev,
          endpoints: {
            ...prev.endpoints,
            life798: {
              ...prev.endpoints.life798,
              deviceId: devRes.data![0].id,
              deviceName: devRes.data![0].name,
            },
          },
        }));
      }
    }
    if (walletRes.ok && walletRes.data) {
      onUpdateState((prev) => ({ ...prev, life798Balance: walletRes.data!.balance }));
    }
    onToast(devRes.ok ? `登录成功，${devRes.message}` : res.message);
  }

  async function handleFetchLifeDevices() {
    setLifeBusy(true);
    const res = await fetchLife798Devices(state.endpoints);
    setLifeBusy(false);
    if (res.ok && res.data) {
      setLifeDevices(res.data);
    }
    onToast(res.message);
  }

  async function handleStartLaundry(label: string, minutes: number) {
    const now = Date.now();
    const endAt = now + minutes * 60_000;
    setNowMs(now);
    onUpdateState((prev) => ({ ...prev, activeLaundry: { label, endAt } }));
    const remindSec = Math.max(10, (minutes - 2) * 60);
    const res = await scheduleLocalReminder(
      2001,
      '洗衣即将完成 · 求是园6栋',
      `${label}模式还剩 2 分钟，准备去洗衣房取衣`,
      remindSec
    );
    onToast(`已开启${label} ${minutes}分钟倒计时（${res.message}）`);
  }

  async function handleRefreshLaundry(overrideFid?: string) {
    const cfg = overrideFid
      ? { ...state.endpoints, laundryRoomFid: overrideFid }
      : state.endpoints;
    const res = await queryLaundryStatus(cfg);
    if (res.ok && res.data) {
      setLaundryMachines(res.data);
    }
    onToast(res.message);
  }

  async function handleSendHyxsSms() {
    setHyxsBusy(true);
    const res = await sendHyxsSmsCode(
      state.endpoints.laundryUrl,
      hyxsPhone,
      state.endpoints.proxyUrl,
      state.endpoints.proxyKey
    );
    setHyxsBusy(false);
    onToast(res.message);
  }

  async function handleLoginHyxs() {
    setHyxsBusy(true);
    const res = await loginHyxs(
      state.endpoints.laundryUrl,
      hyxsPhone,
      hyxsCode,
      state.endpoints.proxyUrl,
      state.endpoints.proxyKey
    );
    if (!res.ok || !res.data) {
      setHyxsBusy(false);
      onToast(res.message);
      return;
    }
    const nextConfig = { ...state.endpoints, laundryToken: res.data.token };
    onUpdateState((prev) => ({ ...prev, endpoints: nextConfig }));
    setHyxsCode('');
    const listRes = await queryLaundryStatus(nextConfig);
    setHyxsBusy(false);
    if (listRes.ok && listRes.data) {
      setLaundryMachines(listRes.data);
      setShowHyxsModal(false);
      onToast(listRes.message);
    } else {
      onToast(res.message);
    }
  }

  async function handleRefreshElectricity() {
    const res = await queryDormElectricity(state.endpoints);
    if (res.ok && res.data) {
      onUpdateState((prev) => ({
        ...prev,
        electricityKwh: res.data!.kwh,
        electricityBalance: res.data!.balance,
      }));
    }
    onToast(res.message);
  }

  async function handleSetLabAlert(course: Course) {
    const checklist = getLabChecklist(course.name).join('、');
    const res = await scheduleLocalReminder(
      1000 + course.startSection,
      `药学实验提醒：${course.name}`,
      `地点：${course.location} · 请携带：${checklist}`,
      5
    );
    onToast(res.message);
  }

  function handleExtractPickups() {
    const parsed = extractPickupCodes(smsDraft);
    if (parsed.length === 0) {
      onToast('未识别到取件码，请确认短信包含如 12-3-4567 或“取件码 884821”');
      return;
    }
    const nowLabel = new Date().toLocaleTimeString('zh-CN', {
      hour: '2-digit',
      minute: '2-digit',
    });
    onUpdateState((prev) => ({
      ...prev,
      pickups: [
        ...parsed.map((item, idx) => ({
          id: `p-${Date.now()}-${idx}`,
          carrier: item.carrier,
          code: item.code,
          station: item.station,
          createdAt: `今天 ${nowLabel}`,
          picked: false,
        })),
        ...prev.pickups,
      ],
    }));
    setSmsDraft('');
    onToast(`已提取 ${parsed.length} 条取件码`);
  }

  return (
    <div className="page">
      <div className="hero-header">
        <div>
          <h1 className="hero-title">今日</h1>
          <div className="row" style={{ gap: 6, marginTop: 2 }}>
            <p className="hero-sub" style={{ margin: 0 }}>
              第 {displayWeek} 周 · {WEEKDAY_NAMES[displayWeekday - 1]}
            </p>
            <button
              type="button"
              className="btn btn-soft btn-sm"
              style={{ padding: '2px 8px', fontSize: 11 }}
              onClick={() => {
                const autoWeek = calculateCurrentWeek(state.semesterStartDate);
                onUpdateState((prev) => ({ ...prev, currentWeek: autoWeek }));
                onToast(`已校准为第 ${autoWeek} 周`);
              }}
            >
              校准
            </button>
          </div>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4 }}>
          <span className="badge">{state.endpoints.dormRoom.replace('红湘校区·', '红湘 · ') || '红湘 · 求是园6栋 605'}</span>
          {nextExam && (
            <span className="badge badge-amber">
              {nextExam.exam.courseName} 还有 {nextExam.days} 天
            </span>
          )}
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
        <div className="metric-box" style={{ padding: '10px 12px' }}>
          <div className="metric-label">{showingTomorrow ? '明日课程' : '今日课程'}</div>
          <div className="metric-value" style={{ fontSize: 19, marginTop: 2 }}>
            {state.courses.length > 0 ? `${dayCourses.length} 节` : '--'}
          </div>
        </div>
        <div className="metric-box" style={{ padding: '10px 12px' }}>
          <div className="metric-label">水费余额</div>
          <div className="metric-value" style={{ fontSize: 19, marginTop: 2 }}>
            {state.endpoints.life798.token ? `¥${state.life798Balance.toFixed(1)}` : '--'}
          </div>
        </div>
        <div className="metric-box" style={{ padding: '10px 12px' }}>
          <div className="metric-label">6楼空闲</div>
          <div className="metric-value" style={{ fontSize: 19, marginTop: 2 }}>
            {laundryMachines.length > 0
              ? `${laundryMachines.filter((m) => m.free).length} 台`
              : '--'}
          </div>
        </div>
      </div>

      {nextClass && (
        <div
          className="metric-box row-between"
          style={{
            padding: '10px 14px',
            background: 'rgba(0, 122, 255, 0.08)',
            border: '0.5px solid rgba(0, 122, 255, 0.18)',
          }}
        >
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 13, fontWeight: 600 }}>
              下一节 · {nextClass.course.name}
            </div>
            <div className="muted" style={{ marginTop: 2 }}>
              {nextClass.startClock}-{nextClass.endClock} · {nextClass.course.location}
            </div>
          </div>
          <span className="badge">
            {nextClass.minutesUntil < 60
              ? `${nextClass.minutesUntil}分钟后`
              : `${Math.floor(nextClass.minutesUntil / 60)}小时${nextClass.minutesUntil % 60}分`}
          </span>
        </div>
      )}

      {(urgentDeadlines.length > 0 || urgentExams.length > 0) && (
        <div
          className="card"
          style={{
            padding: '13px 15px',
            background: 'rgba(255, 59, 48, 0.06)',
            border: '0.5px solid rgba(255, 59, 48, 0.22)',
          }}
        >
          <div className="card-header" style={{ marginBottom: 8 }}>
            <h2 className="card-title" style={{ fontSize: 15, color: '#d70015' }}>
              <CalendarClock size={16} color="#ff3b30" />
              24h 紧迫与近期考试
            </h2>
            <span className="badge badge-danger">
              {urgentDeadlines.length + urgentExams.length} 项提醒
            </span>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {urgentDeadlines.map((d) => {
              const cd = formatCountdown(d.dueAtMs!, nowMs);
              return (
                <div key={d.id} className="row-between" style={{ fontSize: 13 }}>
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {d.kind === 'exam' ? '考试 · ' : ''}
                    {d.title}
                  </span>
                  <span className="badge badge-danger">{cd.label}</span>
                </div>
              );
            })}
            {urgentExams.map(({ exam, days }) => (
              <div key={exam.id} className="row-between" style={{ fontSize: 13 }}>
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  考试 · {exam.courseName} ({exam.date} {exam.time})
                </span>
                <span className="badge badge-danger">
                  {days === 0 ? '今天开考' : `剩 ${days} 天`}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="card">
        <div className="card-header">
          <h2 className="card-title">
            <BookOpen size={17} color="#007aff" />
            {showingTomorrow ? '这是明天的课表' : '今日课表'}（{dayCourses.length}）
          </h2>
          <div className="row" style={{ gap: 6 }}>
            {labCoursesToday.length > 0 && (
              <span className="badge badge-amber">
                <FlaskConical size={12} /> 含实验
              </span>
            )}
            {state.courses.length > 0 && (
              <button
                type="button"
                className="btn btn-soft btn-sm"
                onClick={() => setForceTomorrow((prev) => !(prev ?? smartSchedule.isTomorrow))}
              >
                {showingTomorrow ? '看今天' : '看明天'}
              </button>
            )}
          </div>
        </div>

        {state.courses.length === 0 ? (
          <div className="row-between">
            <span className="muted">登录后同步真实课表</span>
            <div className="row" style={{ gap: 6 }}>
              <button type="button" className="btn btn-primary btn-sm" onClick={onJumpToJwzx}>
                登录教务
              </button>
              <a
                href={state.endpoints.jwzxBaseUrl}
                target="_blank"
                rel="noreferrer"
                className="btn btn-soft btn-sm"
                style={{ textDecoration: 'none' }}
              >
                官网
              </a>
            </div>
          </div>
        ) : dayCourses.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>{showingTomorrow ? '明天无课' : '今日无课'}</p>
        ) : (
          dayCourses.map((course) => {
            const startClock = SECTION_TIMES[course.startSection]?.start ?? '08:00';
            const endClock =
              SECTION_TIMES[Math.min(10, course.startSection + course.span - 1)]?.end ?? '09:40';
            const isLab = isLabCourse(course.name);
            return (
              <div
                key={course.id}
                className="course-item"
                style={{ borderLeftColor: course.color }}
              >
                <div className="row-between">
                  <strong style={{ fontSize: 14 }}>{course.name}</strong>
                  <span className="muted">
                    第{course.startSection}-{course.startSection + course.span - 1}节 ({startClock}-{endClock})
                  </span>
                </div>
                <div className="muted" style={{ marginTop: 3 }}>
                  {course.location} · {course.teacher}
                </div>
                {isLab && (
                  <div className="lab-banner">
                    <div className="row-between">
                      <strong>实验课装备提醒</strong>
                      <button
                        type="button"
                        className="btn btn-amber btn-sm"
                        onClick={() => handleSetLabAlert(course)}
                      >
                        <Bell size={12} /> 测试提醒
                      </button>
                    </div>
                    <div style={{ marginTop: 4 }}>
                      必带：{getLabChecklist(course.name).join(' · ')}
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      <div className="card">
        <div className="card-header">
          <h2 className="card-title">
            <Droplets size={17} color="#007aff" />
            宿舍水电
          </h2>
          <button type="button" className="btn btn-soft btn-sm" onClick={onJumpToConfig}>
            配置
          </button>
        </div>

        <div className="grid-2">
          <div className="metric-box">
            <div className="row-between">
              <span className="metric-label">剩余电量</span>
              <button
                type="button"
                className="btn btn-soft btn-sm"
                style={{ padding: '2px 6px' }}
                onClick={handleRefreshElectricity}
                title="刷新电费"
              >
                <RefreshCw size={12} />
              </button>
            </div>
            <div
              className="metric-value"
              style={{ color: lowPower ? 'var(--danger)' : 'var(--text)', marginTop: 4 }}
            >
              {hasElecData ? (
                <>
                  {state.electricityKwh} <span style={{ fontSize: 12, fontWeight: 600 }}>度</span>
                </>
              ) : (
                '--'
              )}
            </div>
            <div className="row" style={{ marginTop: 6, gap: 6 }}>
              {hasElecData ? (
                <span className={lowPower ? 'badge badge-danger' : 'muted'} style={{ flex: 1 }}>
                  {lowPower ? '请充值' : `¥${state.electricityBalance}`}
                </span>
              ) : (
                <button
                  type="button"
                  className="btn btn-soft btn-sm"
                  style={{ flex: 1, padding: '4px 6px' }}
                  onClick={() => openWeChatMiniProgram('南华大学微校园')}
                >
                  微信查电费
                </button>
              )}
              <button
                type="button"
                className="btn btn-soft btn-sm"
                style={{ padding: '4px 8px' }}
                onClick={() => {
                  setKwhInput(hasElecData ? String(state.electricityKwh) : '');
                  setEditingElec((v) => !v);
                }}
              >
                录入
              </button>
            </div>
          </div>

          <div className="metric-box">
            <div className="row-between">
              <span className="metric-label">慧生活 798</span>
              <div className="row" style={{ gap: 4 }}>
                {state.endpoints.life798.token && (
                  <button
                    type="button"
                    className="btn btn-soft btn-sm"
                    style={{ padding: '2px 6px' }}
                    onClick={handleRefreshLifeWallet}
                    title="刷新余额"
                  >
                    <RefreshCw size={12} />
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-soft btn-sm"
                  style={{ padding: '2px 7px', fontSize: 11 }}
                  onClick={() => {
                    setCaptchaSeed(Math.random());
                    setShowLifeModal(true);
                  }}
                >
                  {state.endpoints.life798.token ? '切换' : '登录'}
                </button>
              </div>
            </div>
            <div className="metric-value" style={{ marginTop: 4 }}>
              {state.endpoints.life798.token ? `¥${state.life798Balance.toFixed(2)}` : '--'}
            </div>
            <div className="muted" style={{ fontSize: 11, marginTop: 2 }}>
              {state.endpoints.life798.deviceName || (state.endpoints.life798.token ? '未选设备' : '未登录')}
            </div>
            <div style={{ marginTop: 6 }}>
              {state.endpoints.life798.token ? (
                <button
                  type="button"
                  className={`btn btn-sm ${waterRunning ? 'btn-danger' : 'btn-primary'}`}
                  style={{ width: '100%' }}
                  onClick={handleToggleWater}
                >
                  <Zap size={13} />
                  {waterRunning ? `停水 ${formatMMSS(waterElapsedSec)}` : '接水 / 洗澡'}
                </button>
              ) : (
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    style={{ width: '100%' }}
                    onClick={() => {
                      setCaptchaSeed(Math.random());
                      setShowLifeModal(true);
                    }}
                  >
                    登录慧生活 798
                  </button>
              )}
            </div>
          </div>
        </div>

        {editingElec && (
          <div className="row" style={{ marginTop: 10 }}>
            <input
              type="number"
              className="input"
              value={kwhInput}
              onChange={(e) => setKwhInput(e.target.value)}
              placeholder="输入当前剩余度数"
            />
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => {
                const val = Number(kwhInput);
                if (!Number.isFinite(val) || val < 0) {
                  onToast('请输入有效的电量度数');
                  return;
                }
                onUpdateState((prev) => ({
                  ...prev,
                  electricityKwh: Number(val.toFixed(1)),
                  electricityBalance: Number((val * 0.61).toFixed(2)),
                }));
                setEditingElec(false);
                onToast('已手动校准电量');
              }}
            >
              保存
            </button>
          </div>
        )}
      </div>

      <div className="card">
        <div className="card-header">
          <h2 className="card-title">
            <Timer size={17} color="#007aff" />
            宿舍洗衣
          </h2>
          <div className="row" style={{ gap: 6 }}>
            <button
              type="button"
              className="btn btn-soft btn-sm"
              onClick={() => setShowHyxsModal(true)}
            >
              {state.endpoints.laundryToken ? '已登录' : '登录'}
            </button>
            <button type="button" className="btn btn-soft btn-sm" onClick={() => handleRefreshLaundry()}>
              <RefreshCw size={12} /> 刷新
            </button>
          </div>
        </div>

        <div className="row" style={{ marginBottom: 10 }}>
          <select
            className="select"
            value={state.endpoints.laundryRoomFid}
            onChange={(e) => {
              const fid = e.target.value;
              onUpdateState((prev) => ({
                ...prev,
                endpoints: { ...prev.endpoints, laundryRoomFid: fid },
              }));
              if (state.endpoints.laundryToken) {
                void handleRefreshLaundry(fid);
              }
            }}
          >
            {QIUSHI6_LAUNDRY_ROOMS.map((room) => (
              <option key={room.fid} value={room.fid}>
                {room.label}
              </option>
            ))}
          </select>
        </div>

        {laundryMachines.length > 0 && (
          <div className="chip-row" style={{ marginBottom: 10 }}>
            {laundryMachines.map((m) => (
              <span
                key={m.id}
                className={`badge ${m.free ? '' : 'badge-amber'}`}
                title={m.tipMessage}
              >
                {m.deviceNo || m.name} · {m.statusName}
                {!m.free && m.remainMin > 0 ? `(${m.remainMin}m)` : ''}
              </span>
            ))}
          </div>
        )}

        {laundryRemainSec > 0 ? (
          <div
            className="row-between"
            style={{ background: 'rgba(0, 122, 255, 0.08)', padding: 12, borderRadius: 14 }}
          >
            <div>
              <div style={{ fontWeight: 600, fontSize: 14 }}>{laundryLabel} 进行中</div>
            </div>
            <div className="row">
              <strong style={{ fontSize: 20, color: 'var(--primary-dark)' }}>
                {formatMMSS(laundryRemainSec)}
              </strong>
              <button
                type="button"
                className="btn btn-soft btn-sm"
                onClick={() => onUpdateState((prev) => ({ ...prev, activeLaundry: null }))}
              >
                结束
              </button>
            </div>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <button
              type="button"
              className="btn btn-primary"
              style={{ width: '100%' }}
              onClick={openWeChatScan}
            >
              微信扫一扫洗衣
            </button>
            <div className="chip-row">
              <button
                type="button"
                className="btn btn-soft btn-sm"
                onClick={() => handleStartLaundry('快洗', 25)}
              >
                快洗 25m
              </button>
              <button
                type="button"
                className="btn btn-soft btn-sm"
                onClick={() => handleStartLaundry('标准洗', 38)}
              >
                标准 38m
              </button>
              <button
                type="button"
                className="btn btn-soft btn-sm"
                onClick={() => handleStartLaundry('大件/烘干', 50)}
              >
                大件 50m
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="card">
        <div className="card-header">
          <h2 className="card-title">
            <Package size={17} color="#ea580c" />
            待取快递（{pendingPickups.length}）& 近期 DDL
          </h2>
        </div>

        <div className="row" style={{ marginBottom: 10 }}>
          <input
            className="input"
            value={smsDraft}
            onChange={(e) => setSmsDraft(e.target.value)}
            placeholder="粘贴菜鸟/京东/顺丰取件短信自动提取..."
          />
          <button
            type="button"
            className="btn btn-primary btn-sm"
            style={{ whiteSpace: 'nowrap' }}
            onClick={handleExtractPickups}
          >
            提取
          </button>
        </div>

        {pendingPickups.length === 0 ? (
          <p className="muted" style={{ margin: '0 0 8px' }}>暂无待取快递</p>
        ) : (
          pendingPickups.map((p) => (
            <div
              key={p.id}
              className="row-between"
              style={{
                padding: '7px 10px',
                background: '#fff7ed',
                borderRadius: 10,
                marginBottom: 6,
              }}
            >
              <div>
                <strong style={{ fontSize: 15, color: '#c2410c' }}>{p.code}</strong>
                <div className="muted">
                  {p.carrier} · {p.station} · {p.createdAt}
                </div>
              </div>
              <button
                type="button"
                className="btn btn-soft btn-sm"
                onClick={() =>
                  onUpdateState((prev) => ({
                    ...prev,
                    pickups: prev.pickups.map((item) =>
                      item.id === p.id ? { ...item, picked: true } : item
                    ),
                  }))
                }
              >
                已取
              </button>
            </div>
          ))
        )}

        <div className="divider" />
        <div className="muted" style={{ marginBottom: 6 }}>待办截止</div>
        {pendingDeadlines.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>暂无待办</p>
        ) : (
          pendingDeadlines.map((d) => {
            const cd = d.dueAtMs ? formatCountdown(d.dueAtMs, nowMs) : null;
            return (
              <div key={d.id} className="row-between" style={{ padding: '4px 0' }}>
                <span style={{ fontSize: 13, minWidth: 0, flex: 1 }}>
                  <span className="badge" style={{ marginRight: 6 }}>{d.source}</span>
                  {d.title}
                </span>
                <div className="row" style={{ gap: 6 }}>
                  {cd && (
                    <span className={`badge ${cd.urgent ? 'badge-danger' : ''}`}>
                      {cd.label}
                    </span>
                  )}
                  <button
                    type="button"
                    className="btn btn-soft btn-sm"
                    onClick={() =>
                      onUpdateState((prev) => ({
                        ...prev,
                        deadlines: prev.deadlines.map((item) =>
                          item.id === d.id ? { ...item, done: true } : item
                        ),
                      }))
                    }
                  >
                    完成
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      {showLifeModal && (
        <div className="modal-backdrop" onClick={() => setShowLifeModal(false)}>
          <div className="modal-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="row-between" style={{ marginBottom: 10 }}>
              <h3 style={{ margin: 0 }}>登录慧生活 798（免抓包）</h3>
              {state.endpoints.life798.token && (
                <button
                  type="button"
                  className="btn btn-soft btn-sm"
                  onClick={() => {
                    onUpdateState((prev) => ({
                      ...prev,
                      endpoints: {
                        ...prev.endpoints,
                        life798: {
                          ...prev.endpoints.life798,
                          token: '',
                          uid: '',
                          deviceId: '',
                          deviceName: '',
                        },
                      },
                    }));
                    setLifeDevices([]);
                    onToast('已清除慧生活 798 登录态');
                  }}
                >
                  退出登录
                </button>
              )}
            </div>

            {!state.endpoints.life798.token ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
                <input
                  className="input"
                  type="tel"
                  placeholder="慧生活 798 绑定手机号"
                  value={lifePhone}
                  onChange={(e) => setLifePhone(e.target.value)}
                />
                <div className="row">
                  <input
                    className="input"
                    style={{ flex: 1 }}
                    placeholder="输入右侧图形验证码"
                    value={lifeCaptcha}
                    onChange={(e) => setLifeCaptcha(e.target.value)}
                  />
                  <img
                    src={getLife798CaptchaUrl(
                      state.endpoints.life798.gateway,
                      captchaSeed,
                      state.endpoints.proxyUrl,
                      state.endpoints.proxyKey
                    )}
                    alt="验证码"
                    title="点击刷新验证码"
                    onClick={() => setCaptchaSeed(Math.random())}
                    style={{
                      height: 38,
                      borderRadius: 8,
                      border: '1px solid #cbd5e1',
                      cursor: 'pointer',
                      background: '#f8fafc',
                    }}
                  />
                </div>
                <div className="row">
                  <input
                    className="input"
                    style={{ flex: 1 }}
                    placeholder="手机短信验证码"
                    value={lifeSms}
                    onChange={(e) => setLifeSms(e.target.value)}
                  />
                  <button
                    type="button"
                    className="btn btn-soft btn-sm"
                    disabled={lifeBusy}
                    onClick={handleSendLifeSms}
                  >
                    获取短信
                  </button>
                </div>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={lifeBusy}
                  onClick={handleLoginLife798}
                >
                  {lifeBusy ? '请求中...' : '登录并拉取我的设备'}
                </button>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div className="row-between">
                  <span className="muted">
                    当前绑定：{state.endpoints.life798.deviceName || state.endpoints.life798.deviceId || '未选择'}
                  </span>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={lifeBusy}
                    onClick={handleFetchLifeDevices}
                  >
                    {lifeBusy ? '刷新中...' : '拉取绑定设备'}
                  </button>
                </div>
                {lifeDevices.map((dev) => (
                  <button
                    key={dev.id}
                    type="button"
                    className="btn btn-soft"
                    style={{
                      justifyContent: 'space-between',
                      textAlign: 'left',
                      border:
                        state.endpoints.life798.deviceId === dev.id
                          ? '1.5px solid var(--primary)'
                          : undefined,
                    }}
                    onClick={() => {
                      onUpdateState((prev) => ({
                        ...prev,
                        endpoints: {
                          ...prev.endpoints,
                          life798: {
                            ...prev.endpoints.life798,
                            deviceId: dev.id,
                            deviceName: dev.name,
                          },
                        },
                      }));
                      setShowLifeModal(false);
                      onToast(`已绑定设备：${dev.name}`);
                    }}
                  >
                    <div>
                      <div style={{ fontWeight: 700 }}>{dev.name}</div>
                      <div className="muted">{dev.location || dev.id}</div>
                    </div>
                    <span className="badge">
                      {state.endpoints.life798.deviceId === dev.id ? '当前' : '选用'}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {showHyxsModal && (
        <div className="modal-backdrop" onClick={() => setShowHyxsModal(false)}>
          <div className="modal-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="row-between" style={{ marginBottom: 10 }}>
              <h3 style={{ margin: 0 }}>登录桓延新盛（免抓包）</h3>
              {state.endpoints.laundryToken && (
                <button
                  type="button"
                  className="btn btn-soft btn-sm"
                  onClick={() => {
                    onUpdateState((prev) => ({
                      ...prev,
                      endpoints: { ...prev.endpoints, laundryToken: '' },
                    }));
                    setLaundryMachines([]);
                    onToast('已清除桓延新盛登录态');
                  }}
                >
                  退出登录
                </button>
              )}
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
              <input
                className="input"
                type="tel"
                placeholder="桓延新盛绑定手机号"
                value={hyxsPhone}
                onChange={(e) => setHyxsPhone(e.target.value)}
              />
              <div className="row">
                <input
                  className="input"
                  style={{ flex: 1 }}
                  placeholder="短信验证码"
                  value={hyxsCode}
                  onChange={(e) => setHyxsCode(e.target.value)}
                />
                <button
                  type="button"
                  className="btn btn-soft btn-sm"
                  disabled={hyxsBusy}
                  onClick={handleSendHyxsSms}
                >
                  获取验证码
                </button>
              </div>
              <button
                type="button"
                className="btn btn-primary"
                disabled={hyxsBusy}
                onClick={handleLoginHyxs}
              >
                {hyxsBusy ? '登录中...' : '登录并同步'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
