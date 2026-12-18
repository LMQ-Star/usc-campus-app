import { useEffect, useState } from 'react';
import {
  Award,
  CalendarClock,
  CalendarPlus,
  CheckCircle2,
  ClipboardList,
  Footprints,
  GraduationCap,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import type { AppState, DeadlineSource } from '../types';
import { calculateGPA, scoreToGradePoint } from '../lib/gpa';
import {
  daysUntilExam,
  exportRemindersToICS,
  formatCountdown,
  parseDeadlineMs,
  shareOrDownloadICS,
} from '../lib/pharmacy';
import {
  clearChaoxingSession,
  hasSavedChaoxingSession,
  syncChaoxingTasks,
} from '../lib/services';

interface StudyTabProps {
  state: AppState;
  onUpdateState: (updater: (prev: AppState) => AppState) => void;
  onToast: (msg: string) => void;
  onJumpToJwzx: () => void;
}

const DDL_SOURCES: Array<'全部' | DeadlineSource> = ['全部', '学习通', '知到', '实验报告', '其他'];

export function StudyTab({ state, onUpdateState, onToast, onJumpToJwzx }: StudyTabProps) {
  const [gradeName, setGradeName] = useState('');
  const [gradeCredit, setGradeCredit] = useState('2');
  const [gradeScore, setGradeScore] = useState('88');

  const [ddlFilter, setDdlFilter] = useState<'全部' | DeadlineSource>('全部');
  const [ddlTitle, setDdlTitle] = useState('');
  const [ddlSource, setDdlSource] = useState<DeadlineSource>('学习通');
  const [ddlDue, setDdlDue] = useState('本周日 23:59');

  const [examName, setExamName] = useState('');
  const [examDate, setExamDate] = useState('2027-01-12');
  const [examTime, setExamTime] = useState('09:00');
  const [examLoc, setExamLoc] = useState('');
  const [examSeat, setExamSeat] = useState('');

  const [nowMs, setNowMs] = useState(() => Date.now());
  const [showCxModal, setShowCxModal] = useState(false);
  const [cxPhone, setCxPhone] = useState('');
  const [cxPass, setCxPass] = useState('');
  const [cxBusy, setCxBusy] = useState(false);
  const [cxLoggedIn, setCxLoggedIn] = useState(() => hasSavedChaoxingSession());

  useEffect(() => {
    if (!state.deadlines.some((d) => !d.done && Boolean(d.dueAtMs))) return;
    setNowMs(Date.now());
    const timer = window.setInterval(() => setNowMs(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, [state.deadlines]);

  const gpaStats = calculateGPA(state.grades);
  const scCurrent = state.secondClass.reduce((acc, s) => acc + s.current, 0);
  const scTarget = state.secondClass.reduce((acc, s) => acc + s.target, 0);
  const sortedExams = [...state.exams].sort((a, b) => a.date.localeCompare(b.date));
  const runPct = Math.min(
    100,
    (state.campusRun.completedKm / Math.max(1, state.campusRun.targetKm)) * 100
  );

  const visibleDeadlines =
    ddlFilter === '全部'
      ? state.deadlines
      : state.deadlines.filter((d) => d.source === ddlFilter);

  function handleAddGrade() {
    const credit = Number(gradeCredit);
    const score = Number(gradeScore);
    if (!gradeName.trim() || !Number.isFinite(credit) || credit <= 0 || !Number.isFinite(score)) {
      onToast('请填写正确的课程名、学分和分数');
      return;
    }
    onUpdateState((prev) => ({
      ...prev,
      grades: [
        ...prev.grades,
        {
          id: `g-${Date.now()}`,
          name: gradeName.trim(),
          credit,
          score,
          term: '2026-2027-1',
        },
      ],
    }));
    setGradeName('');
    onToast('已加入 GPA 模拟计算');
  }

  function handleAddDeadline() {
    if (!ddlTitle.trim()) {
      onToast('请输入作业或实验报告名称');
      return;
    }
    const dueLabel = ddlDue.trim() || '待定';
    const dueAtMs = parseDeadlineMs(dueLabel);
    onUpdateState((prev) => ({
      ...prev,
      deadlines: [
        {
          id: `d-${Date.now()}`,
          title: ddlTitle.trim(),
          source: ddlSource,
          dueAt: dueLabel,
          dueAtMs,
          kind: 'homework',
          done: false,
        },
        ...prev.deadlines,
      ],
    }));
    setDdlTitle('');
    onToast('已添加 DDL');
  }

  async function handleExportRemindersICS() {
    const hasPendingDated = state.deadlines.some(
      (d) => !d.done && d.dueAtMs && Number.isFinite(d.dueAtMs)
    );
    if (!hasPendingDated && state.exams.length === 0) {
      onToast('请先同步学习通/教务，或添加带具体日期的作业与考试');
      return;
    }
    const ics = exportRemindersToICS(state.deadlines, state.exams);
    const msg = await shareOrDownloadICS(
      ics,
      '南华作业与考试提醒.ics',
      '南华作业与考试 24h+2h 提醒'
    );
    if (msg) onToast(msg);
  }

  async function handleSyncChaoxing(useSavedSession: boolean) {
    setCxBusy(true);
    const res = await syncChaoxingTasks(
      state.endpoints,
      useSavedSession ? undefined : cxPhone,
      useSavedSession ? undefined : cxPass
    );
    setCxBusy(false);
    setCxLoggedIn(hasSavedChaoxingSession());
    if (res.ok && res.data) {
      const { deadlines: syncedTasks, exams: syncedExams } = res.data;
      onUpdateState((prev) => {
        const doneKeys = new Set(
          prev.deadlines.filter((d) => d.done).map((d) => `${d.title}|${d.dueAt}`)
        );
        const keptManual = prev.deadlines.filter(
          (d) => d.source !== '学习通' || (!d.id.startsWith('cxw-') && !d.id.startsWith('cxe-'))
        );
        const nextChaoxing = syncedTasks.map((t) =>
          doneKeys.has(`${t.title}|${t.dueAt}`) ? { ...t, done: true } : t
        );
        const keptExams = prev.exams.filter((ex) => !ex.id.startsWith('cxex-'));
        return {
          ...prev,
          deadlines: [...nextChaoxing, ...keptManual],
          exams: [...keptExams, ...syncedExams],
        };
      });
      setCxPass('');
      setShowCxModal(false);
    }
    onToast(res.message);
  }

  function handleAddExam() {
    if (!examName.trim() || !examDate.trim()) {
      onToast('请填写考试科目和日期');
      return;
    }
    onUpdateState((prev) => ({
      ...prev,
      exams: [
        ...prev.exams,
        {
          id: `ex-${Date.now()}`,
          courseName: examName.trim(),
          date: examDate,
          time: examTime.trim() || '09:00',
          location: examLoc.trim() || '红湘教学楼待定',
          seat: examSeat.trim() || '待分配',
        },
      ],
    }));
    setExamName('');
    setExamLoc('');
    setExamSeat('');
    onToast('已添加考试安排');
  }

  return (
    <div className="page">
      <div className="hero-header">
        <div>
          <h1 className="hero-title">学业</h1>
        </div>
        <span className="badge">药学大一</span>
      </div>

      <div className="card">
        <div className="card-header">
          <h2 className="card-title">
            <GraduationCap size={18} color="#007aff" />
            绩点统计
          </h2>
          <span className="muted">5.0 制</span>
        </div>

        <div
          style={{
            background: 'linear-gradient(135deg, #007aff, #32ade6)',
            color: '#fff',
            borderRadius: 18,
            padding: 15,
            marginBottom: 12,
          }}
        >
          <div className="row-between">
            <div>
              <div style={{ fontSize: 12, opacity: 0.88 }}>当前加权绩点</div>
              <div style={{ fontSize: 32, fontWeight: 700, letterSpacing: -1, fontVariantNumeric: 'tabular-nums' }}>
                {state.grades.length > 0 ? gpaStats.gpa.toFixed(4) : '--'}
              </div>
            </div>
            <div style={{ textAlign: 'right', fontSize: 12, opacity: 0.92 }}>
              <div>总学分：{gpaStats.totalCredits}</div>
              <div>已修：{state.grades.length} 门</div>
            </div>
          </div>
        </div>

        {state.grades.length === 0 && (
          <div className="row-between" style={{ marginBottom: 10 }}>
            <span className="muted">暂无成绩记录</span>
            <div className="row" style={{ gap: 6 }}>
              <button type="button" className="btn btn-primary btn-sm" onClick={onJumpToJwzx}>
                登录教务同步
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
        )}

        <div className="row" style={{ marginBottom: 10 }}>
          <input
            className="input"
            style={{ flex: 2 }}
            placeholder="课程名"
            value={gradeName}
            onChange={(e) => setGradeName(e.target.value)}
          />
          <input
            type="number"
            className="input"
            style={{ flex: 1 }}
            placeholder="学分"
            step="0.5"
            value={gradeCredit}
            onChange={(e) => setGradeCredit(e.target.value)}
          />
          <input
            type="number"
            className="input"
            style={{ flex: 1 }}
            placeholder="分数"
            value={gradeScore}
            onChange={(e) => setGradeScore(e.target.value)}
          />
          <button type="button" className="btn btn-primary btn-sm" onClick={handleAddGrade}>
            <Plus size={14} />
          </button>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {state.grades.map((g) => (
            <div
              key={g.id}
              className="row-between"
              style={{
                padding: '7px 10px',
                borderRadius: 10,
                background: '#f8fafc',
                fontSize: 13,
              }}
            >
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {g.name}
                </div>
                <div className="muted">
                  {g.credit} 学分 · 绩点 {scoreToGradePoint(g.score).toFixed(2)}
                </div>
              </div>
              <div className="row">
                <input
                  type="number"
                  className="input"
                  style={{ width: 62, padding: '4px 6px', textAlign: 'center' }}
                  min={0}
                  max={100}
                  value={g.score}
                  onChange={(e) => {
                    const nextScore = Number(e.target.value);
                    onUpdateState((prev) => ({
                      ...prev,
                      grades: prev.grades.map((item) =>
                        item.id === g.id ? { ...item, score: nextScore } : item
                      ),
                    }));
                  }}
                />
                <button
                  type="button"
                  className="btn btn-soft btn-sm"
                  style={{ padding: '5px 7px' }}
                  onClick={() =>
                    onUpdateState((prev) => ({
                      ...prev,
                      grades: prev.grades.filter((item) => item.id !== g.id),
                    }))
                  }
                >
                  <Trash2 size={13} color="#dc2626" />
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <h2 className="card-title">
            <Award size={18} color="#d97706" />
            第二课堂
          </h2>
          <div className="row" style={{ gap: 6 }}>
            <span className="badge">
              {scCurrent.toFixed(1)} / {scTarget.toFixed(1)}
            </span>
            <a
              href="https://www.5idream.net/"
              target="_blank"
              rel="noreferrer"
              className="btn btn-soft btn-sm"
              style={{ textDecoration: 'none' }}
            >
              到梦空间
            </a>
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {state.secondClass.map((sc) => {
            const pct = Math.min(100, (sc.current / Math.max(0.1, sc.target)) * 100);
            return (
              <div key={sc.id}>
                <div className="row-between" style={{ marginBottom: 4 }}>
                  <span style={{ fontSize: 13, fontWeight: 600 }}>{sc.moduleName}</span>
                  <div className="row">
                    <button
                      type="button"
                      className="btn btn-soft btn-sm"
                      style={{ padding: '2px 8px' }}
                      onClick={() =>
                        onUpdateState((prev) => ({
                          ...prev,
                          secondClass: prev.secondClass.map((item) =>
                            item.id === sc.id
                              ? { ...item, current: Math.max(0, Number((item.current - 0.5).toFixed(1))) }
                              : item
                          ),
                        }))
                      }
                    >
                      -0.5
                    </button>
                    <span className="muted" style={{ minWidth: 52, textAlign: 'center' }}>
                      {sc.current.toFixed(1)}/{sc.target.toFixed(1)}
                    </span>
                    <button
                      type="button"
                      className="btn btn-soft btn-sm"
                      style={{ padding: '2px 8px' }}
                      onClick={() =>
                        onUpdateState((prev) => ({
                          ...prev,
                          secondClass: prev.secondClass.map((item) =>
                            item.id === sc.id
                              ? { ...item, current: Number((item.current + 0.5).toFixed(1)) }
                              : item
                          ),
                        }))
                      }
                    >
                      +0.5
                    </button>
                  </div>
                </div>
                <div className="progress-track">
                  <div className="progress-fill" style={{ width: `${pct}%` }} />
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <h2 className="card-title">
            <ClipboardList size={18} color="#007aff" />
            作业与 DDL
          </h2>
          <div className="row" style={{ gap: 6 }}>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => setShowCxModal(true)}
            >
              <RefreshCw size={12} /> {cxLoggedIn ? '刷新学习通' : '同步学习通'}
            </button>
            <button
              type="button"
              className="btn btn-soft btn-sm"
              onClick={() => void handleExportRemindersICS()}
              title="导出提前24h+2h日历提醒"
            >
              <CalendarPlus size={12} /> 24h提醒
            </button>
          </div>
        </div>

        <div className="chip-row" style={{ marginBottom: 10 }}>
          {DDL_SOURCES.map((src) => (
            <button
              key={src}
              type="button"
              className={`chip ${ddlFilter === src ? 'active' : ''}`}
              onClick={() => setDdlFilter(src)}
            >
              {src}
            </button>
          ))}
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 7, marginBottom: 10 }}>
          <input
            className="input"
            placeholder="任务名称（如 有机化学实验报告）"
            value={ddlTitle}
            onChange={(e) => setDdlTitle(e.target.value)}
          />
          <div className="row">
            <select
              className="select"
              value={ddlSource}
              onChange={(e) => setDdlSource(e.target.value as DeadlineSource)}
            >
              <option value="学习通">学习通</option>
              <option value="知到">知到</option>
              <option value="实验报告">实验报告</option>
              <option value="其他">其他</option>
            </select>
            <input
              className="input"
              placeholder="如 12-20 23:59 或 剩2天"
              value={ddlDue}
              onChange={(e) => setDdlDue(e.target.value)}
            />
            <button
              type="button"
              className="btn btn-primary btn-sm"
              style={{ whiteSpace: 'nowrap' }}
              onClick={handleAddDeadline}
            >
              添加
            </button>
          </div>
        </div>

        {visibleDeadlines.map((d) => {
          const cd = !d.done && d.dueAtMs ? formatCountdown(d.dueAtMs, nowMs) : null;
          return (
            <div
              key={d.id}
              className="row-between"
              style={{
                padding: '8px 10px',
                background: cd?.urgent
                  ? 'rgba(255, 59, 48, 0.08)'
                  : d.done
                    ? '#f1f5f9'
                    : '#f8fafc',
                borderRadius: 10,
                marginBottom: 6,
                opacity: d.done ? 0.65 : 1,
              }}
            >
              <div
                style={{ flex: 1, minWidth: 0, cursor: 'pointer' }}
                onClick={() =>
                  onUpdateState((prev) => ({
                    ...prev,
                    deadlines: prev.deadlines.map((item) =>
                      item.id === d.id ? { ...item, done: !item.done } : item
                    ),
                  }))
                }
              >
                <div style={{ fontSize: 13, fontWeight: 600, textDecoration: d.done ? 'line-through' : 'none' }}>
                  <CheckCircle2
                    size={14}
                    color={d.done ? '#007aff' : cd?.urgent ? '#ff3b30' : '#8e8e93'}
                    style={{ verticalAlign: 'text-bottom', marginRight: 5 }}
                  />
                  {d.kind === 'exam' && (
                    <span className="badge badge-amber" style={{ marginRight: 5 }}>
                      考试
                    </span>
                  )}
                  {d.title}
                </div>
                <div className="muted" style={{ marginLeft: 19 }}>
                  {d.source} · 截止 {d.dueAt}
                </div>
              </div>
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
                      deadlines: prev.deadlines.filter((item) => item.id !== d.id),
                    }))
                  }
                >
                  删
                </button>
              </div>
            </div>
          );
        })}
      </div>

      <div className="card">
        <div className="card-header">
          <h2 className="card-title">
            <CalendarClock size={18} color="#dc2626" />
            考试倒计时
          </h2>
          <div className="row" style={{ gap: 6 }}>
            <button type="button" className="btn btn-soft btn-sm" onClick={onJumpToJwzx}>
              教务同步
            </button>
            <button
              type="button"
              className="btn btn-soft btn-sm"
              onClick={() => void handleExportRemindersICS()}
            >
              <CalendarPlus size={12} /> 导出日历
            </button>
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 7, marginBottom: 10 }}>
          <div className="grid-2">
            <input
              className="input"
              placeholder="考试科目"
              value={examName}
              onChange={(e) => setExamName(e.target.value)}
            />
            <input
              type="date"
              className="input"
              value={examDate}
              onChange={(e) => setExamDate(e.target.value)}
            />
          </div>
          <div className="row">
            <input
              className="input"
              style={{ flex: 2 }}
              placeholder="考场地点"
              value={examLoc}
              onChange={(e) => setExamLoc(e.target.value)}
            />
            <input
              className="input"
              style={{ flex: 1 }}
              placeholder="座位"
              value={examSeat}
              onChange={(e) => setExamSeat(e.target.value)}
            />
            <input
              className="input"
              style={{ flex: 1 }}
              placeholder="时间"
              value={examTime}
              onChange={(e) => setExamTime(e.target.value)}
            />
            <button type="button" className="btn btn-primary btn-sm" onClick={handleAddExam}>
              <Plus size={14} />
            </button>
          </div>
        </div>

        {sortedExams.map((ex) => {
          const days = daysUntilExam(ex.date);
          return (
            <div
              key={ex.id}
              className="row-between"
              style={{
                padding: '8px 10px',
                background: '#f8fafc',
                borderRadius: 10,
                marginBottom: 6,
              }}
            >
              <div>
                <div style={{ fontSize: 13, fontWeight: 700 }}>{ex.courseName}</div>
                <div className="muted">
                  {ex.date} {ex.time} · {ex.location} · 座号 {ex.seat}
                </div>
              </div>
              <div className="row">
                <span className={`badge ${days >= 0 && days <= 7 ? 'badge-danger' : 'badge-amber'}`}>
                  {days > 0 ? `剩 ${days} 天` : days === 0 ? '今天开考' : '已结束'}
                </span>
                <button
                  type="button"
                  className="btn btn-soft btn-sm"
                  onClick={() =>
                    onUpdateState((prev) => ({
                      ...prev,
                      exams: prev.exams.filter((item) => item.id !== ex.id),
                    }))
                  }
                >
                  删
                </button>
              </div>
            </div>
          );
        })}
      </div>

      <div className="card">
        <div className="card-header">
          <h2 className="card-title">
            <Footprints size={18} color="#059669" />
            学期校园跑进度
          </h2>
          <span className="badge">
            {state.campusRun.completedKm.toFixed(1)} / {state.campusRun.targetKm} km
          </span>
        </div>
        <div className="progress-track" style={{ marginBottom: 8 }}>
          <div className="progress-fill" style={{ width: `${runPct}%` }} />
        </div>
        <div className="row-between">
          <span className="muted">
            已打卡 {state.campusRun.completedCount} / {state.campusRun.targetCount} 次
          </span>
          <div className="row">
            <button
              type="button"
              className="btn btn-soft btn-sm"
              onClick={() =>
                onUpdateState((prev) => ({
                  ...prev,
                  campusRun: {
                    ...prev.campusRun,
                    completedKm: Math.max(0, Number((prev.campusRun.completedKm - 2).toFixed(1))),
                    completedCount: Math.max(0, prev.campusRun.completedCount - 1),
                  },
                }))
              }
            >
              -1次
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => {
                onUpdateState((prev) => ({
                  ...prev,
                  campusRun: {
                    ...prev.campusRun,
                    completedKm: Number((prev.campusRun.completedKm + 2).toFixed(1)),
                    completedCount: prev.campusRun.completedCount + 1,
                  },
                }));
                onToast('校园跑 +2.0 km（+1次）');
              }}
            >
              +2.0 km / +1 次
            </button>
          </div>
        </div>
      </div>
      {showCxModal && (
        <div className="modal-backdrop" onClick={() => setShowCxModal(false)}>
          <div className="modal-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="row-between" style={{ marginBottom: 10 }}>
              <h3 style={{ margin: 0 }}>同步学习通作业与考试</h3>
              {cxLoggedIn && (
                <button
                  type="button"
                  className="btn btn-soft btn-sm"
                  onClick={() => {
                    clearChaoxingSession();
                    setCxLoggedIn(false);
                    onToast('已清除学习通本地登录态');
                  }}
                >
                  切换账号
                </button>
              )}
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
              {cxLoggedIn ? (
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={cxBusy}
                  onClick={() => void handleSyncChaoxing(true)}
                >
                  {cxBusy ? '同步中...' : '一键拉取未交作业与在线考试'}
                </button>
              ) : (
                <>
                  <input
                    className="input"
                    type="tel"
                    placeholder="学习通绑定手机号"
                    value={cxPhone}
                    onChange={(e) => setCxPhone(e.target.value)}
                  />
                  <input
                    className="input"
                    type="password"
                    placeholder="学习通登录密码"
                    value={cxPass}
                    onChange={(e) => setCxPass(e.target.value)}
                  />
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={cxBusy}
                    onClick={() => void handleSyncChaoxing(false)}
                  >
                    {cxBusy ? '正在登录并扫描课程...' : '登录并同步学习通'}
                  </button>
                </>
              )}
              <a
                href="https://i.chaoxing.com/"
                target="_blank"
                rel="noreferrer"
                className="btn btn-soft"
                style={{ textDecoration: 'none' }}
              >
                打开学习通网页
              </a>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
