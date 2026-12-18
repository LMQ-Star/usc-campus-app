import { useCallback, useEffect, useState } from 'react';
import { CalendarPlus, Download, FlaskConical, Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react';
import type { AppState, Course, WeekType } from '../types';
import {
  calculateCurrentWeek,
  exportCoursesToICS,
  isCourseInWeek,
  isLabCourse,
} from '../lib/pharmacy';
import { fetchJwzxCaptchaDataUrl, syncJwzxSchedule } from '../lib/services';

interface ScheduleTabProps {
  state: AppState;
  onUpdateState: (updater: (prev: AppState) => AppState) => void;
  onToast: (msg: string) => void;
  autoOpenSync?: boolean;
  onClearAutoSync?: () => void;
}

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'];
const COLORS = ['#007aff', '#2563eb', '#7c3aed', '#d97706', '#059669', '#dc2626', '#db2777'];

export function ScheduleTab({
  state,
  onUpdateState,
  onToast,
  autoOpenSync,
  onClearAutoSync,
}: ScheduleTabProps) {
  const [selectedCourse, setSelectedCourse] = useState<Course | null>(null);
  const [showAdd, setShowAdd] = useState(false);
  const [editingCourseId, setEditingCourseId] = useState<string | null>(null);
  const [showSync, setShowSync] = useState(false);
  const [stuId, setStuId] = useState('');
  const [stuPass, setStuPass] = useState('');
  const [jwCaptcha, setJwCaptcha] = useState('');
  const [jwCaptchaSrc, setJwCaptchaSrc] = useState('');
  const [captchaLoading, setCaptchaLoading] = useState(false);
  const [captchaFailed, setCaptchaFailed] = useState(false);
  const [syncing, setSyncing] = useState(false);

  const [form, setForm] = useState({
    name: '',
    teacher: '',
    location: '',
    weekday: 1,
    startSection: 1,
    span: 2,
    startWeek: 1,
    endWeek: 16,
    weekType: 'all' as WeekType,
  });

  const refreshJwCaptcha = useCallback(() => {
    setCaptchaLoading(true);
    setCaptchaFailed(false);
    setJwCaptchaSrc('');
    void fetchJwzxCaptchaDataUrl(
      state.endpoints.jwzxBaseUrl,
      state.endpoints.proxyUrl,
      state.endpoints.proxyKey
    )
      .then((src) => {
        setJwCaptchaSrc(src);
        if (!src) setCaptchaFailed(true);
      })
      .catch(() => {
        setCaptchaFailed(true);
      })
      .finally(() => {
        setCaptchaLoading(false);
      });
  }, [state.endpoints.jwzxBaseUrl, state.endpoints.proxyUrl, state.endpoints.proxyKey]);

  useEffect(() => {
    if (autoOpenSync) {
      setShowSync(true);
      onClearAutoSync?.();
    }
  }, [autoOpenSync, onClearAutoSync]);

  useEffect(() => {
    if (showSync) {
      refreshJwCaptcha();
    }
  }, [showSync, refreshJwCaptcha]);

  const weekCourses = state.courses.filter((c) => isCourseInWeek(c, state.currentWeek));

  async function handleExportICS() {
    const ics = exportCoursesToICS(state.courses, state.semesterStartDate);
    if (typeof File !== 'undefined' && navigator.share) {
      const file = new File([ics], '南华大学课表.ics', { type: 'text/calendar;charset=utf-8' });
      if (!navigator.canShare || navigator.canShare({ files: [file] })) {
        try {
          await navigator.share({ files: [file], title: '南华大学课表' });
          onToast('已调起系统分享，可直接导入到系统日历');
          return;
        } catch (err) {
          if (err instanceof Error && err.name === 'AbortError') return;
        }
      }
    }

    const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = '南华大学课表.ics';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    navigator.clipboard?.writeText(ics).catch(() => {});
    onToast('已生成 南华大学课表.ics（同时复制文本备用）');
  }

  async function handleSyncJwzx() {
    setSyncing(true);
    const res = await syncJwzxSchedule(state.endpoints, stuId, stuPass, jwCaptcha);
    setSyncing(false);
    if (res.ok && res.data) {
      const { courses, grades } = res.data;
      onUpdateState((prev) => ({
        ...prev,
        courses: courses.length > 0 ? courses : prev.courses,
        grades: grades.length > 0 ? grades : prev.grades,
      }));
      setStuPass('');
      setJwCaptcha('');
      setShowSync(false);
    } else {
      refreshJwCaptcha();
    }
    onToast(res.message);
  }

  function resetCourseForm() {
    setEditingCourseId(null);
    setForm({
      name: '',
      teacher: '',
      location: '',
      weekday: 1,
      startSection: 1,
      span: 2,
      startWeek: 1,
      endWeek: 16,
      weekType: 'all',
    });
  }

  function openEditCourse(course: Course) {
    setEditingCourseId(course.id);
    setForm({
      name: course.name,
      teacher: course.teacher,
      location: course.location,
      weekday: course.weekday,
      startSection: course.startSection,
      span: course.span,
      startWeek: course.startWeek,
      endWeek: course.endWeek,
      weekType: course.weekType,
    });
    setSelectedCourse(null);
    setShowAdd(true);
  }

  function handleSaveCourse() {
    if (!form.name.trim() || !form.location.trim()) {
      onToast('请填写课程名称与教室地点');
      return;
    }
    if (editingCourseId) {
      onUpdateState((prev) => ({
        ...prev,
        courses: prev.courses.map((c) =>
          c.id === editingCourseId
            ? {
                ...c,
                name: form.name.trim(),
                teacher: form.teacher.trim() || '待定',
                location: form.location.trim(),
                weekday: Number(form.weekday),
                startSection: Number(form.startSection),
                span: Number(form.span),
                startWeek: Number(form.startWeek),
                endWeek: Number(form.endWeek),
                weekType: form.weekType,
              }
            : c
        ),
      }));
      onToast('已更新课程');
    } else {
      const newCourse: Course = {
        id: `c-${Date.now()}`,
        name: form.name.trim(),
        teacher: form.teacher.trim() || '待定',
        location: form.location.trim(),
        weekday: Number(form.weekday),
        startSection: Number(form.startSection),
        span: Number(form.span),
        startWeek: Number(form.startWeek),
        endWeek: Number(form.endWeek),
        weekType: form.weekType,
        color: COLORS[state.courses.length % COLORS.length],
      };
      onUpdateState((prev) => ({ ...prev, courses: [...prev.courses, newCourse] }));
      onToast('已添加课程');
    }
    setShowAdd(false);
    resetCourseForm();
  }

  return (
    <div className="page">
      <div className="hero-header">
        <div>
          <h1 className="hero-title">课程表</h1>
        </div>
        <div className="row">
          <button type="button" className="btn btn-soft btn-sm" onClick={handleExportICS}>
            <Download size={13} /> .ics
          </button>
          <button type="button" className="btn btn-soft btn-sm" onClick={() => setShowSync(true)}>
            <RefreshCw size={13} /> 教务
          </button>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => {
              resetCourseForm();
              setShowAdd(true);
            }}
          >
            <Plus size={14} />
          </button>
        </div>
      </div>

      <div className="card" style={{ padding: '10px 12px' }}>
        <div className="row-between">
          <button
            type="button"
            className="btn btn-soft btn-sm"
            onClick={() =>
              onUpdateState((prev) => ({ ...prev, currentWeek: Math.max(1, prev.currentWeek - 1) }))
            }
          >
            上一周
          </button>
          <strong style={{ fontSize: 14 }}>第 {state.currentWeek} 周（共 {weekCourses.length} 门）</strong>
          <button
            type="button"
            className="btn btn-soft btn-sm"
            onClick={() =>
              onUpdateState((prev) => ({ ...prev, currentWeek: Math.min(20, prev.currentWeek + 1) }))
            }
          >
            下一周
          </button>
        </div>
        <div className="row" style={{ marginTop: 8 }}>
          <span className="muted" style={{ whiteSpace: 'nowrap' }}>第1周周一：</span>
          <input
            type="date"
            className="input"
            style={{ padding: '4px 8px', fontSize: 12 }}
            value={state.semesterStartDate}
            onChange={(e) => {
              const nextDate = e.target.value;
              if (!nextDate) return;
              const nextWeek = calculateCurrentWeek(nextDate);
              onUpdateState((prev) => ({
                ...prev,
                semesterStartDate: nextDate,
                currentWeek: nextWeek,
              }));
              onToast(`已按校历重算为第 ${nextWeek} 周`);
            }}
          />
        </div>
      </div>

      <div className="card" style={{ padding: 8 }}>
        <div className="timetable-grid">
          <div className="timetable-head">节</div>
          {WEEKDAYS.map((w) => (
            <div key={w} className="timetable-head">
              {w}
            </div>
          ))}

          {Array.from({ length: 10 }, (_, idx) => idx + 1).map((sec) => (
            <div
              key={`sec-${sec}`}
              className="timetable-sec"
              style={{ gridColumn: 1, gridRow: sec + 1 }}
            >
              {sec}
            </div>
          ))}

          {weekCourses.map((course) => {
            const isLab = isLabCourse(course.name);
            return (
              <div
                key={course.id}
                className="timetable-cell"
                style={{
                  gridColumn: course.weekday + 1,
                  gridRow: `${course.startSection + 1} / span ${course.span}`,
                  background: course.color,
                }}
                onClick={() => setSelectedCourse(course)}
              >
                <div style={{ fontWeight: 700 }}>
                  {isLab ? '⚗️ ' : ''}
                  {course.name}
                </div>
                <div style={{ opacity: 0.9, fontSize: 9 }}>{course.location}</div>
              </div>
            );
          })}
        </div>
      </div>

      {selectedCourse && (
        <div className="modal-backdrop" onClick={() => setSelectedCourse(null)}>
          <div className="modal-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="row-between" style={{ marginBottom: 10 }}>
              <h3 style={{ margin: 0 }}>{selectedCourse.name}</h3>
              {isLabCourse(selectedCourse.name) && (
                <span className="badge badge-amber">
                  <FlaskConical size={12} /> 药学实验课
                </span>
              )}
            </div>
            <p className="muted">教室：{selectedCourse.location}</p>
            <p className="muted">教师：{selectedCourse.teacher}</p>
            <p className="muted">
              时间：周{WEEKDAYS[selectedCourse.weekday - 1]} 第{selectedCourse.startSection}-
              {selectedCourse.startSection + selectedCourse.span - 1}节 · 第{selectedCourse.startWeek}-
              {selectedCourse.endWeek}周
            </p>
            <div className="row" style={{ marginTop: 14 }}>
              <button
                type="button"
                className="btn btn-primary"
                style={{ flex: 1 }}
                onClick={() => openEditCourse(selectedCourse)}
              >
                <Pencil size={14} /> 编辑
              </button>
              <button
                type="button"
                className="btn btn-danger"
                style={{ flex: 1 }}
                onClick={() => {
                  onUpdateState((prev) => ({
                    ...prev,
                    courses: prev.courses.filter((c) => c.id !== selectedCourse.id),
                  }));
                  setSelectedCourse(null);
                  onToast('已删除课程');
                }}
              >
                <Trash2 size={14} /> 删除
              </button>
              <button
                type="button"
                className="btn btn-soft"
                onClick={() => setSelectedCourse(null)}
              >
                关闭
              </button>
            </div>
          </div>
        </div>
      )}

      {showAdd && (
        <div
          className="modal-backdrop"
          onClick={() => {
            setShowAdd(false);
            resetCourseForm();
          }}
        >
          <div className="modal-sheet" onClick={(e) => e.stopPropagation()}>
            <h3 style={{ marginTop: 0 }}>{editingCourseId ? '编辑课程' : '添加课程'}</h3>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
              <input
                className="input"
                placeholder="课程名（含“实验”自动触发白大褂提醒）"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
              <input
                className="input"
                placeholder="地点（如 红湘第1教学楼 203）"
                value={form.location}
                onChange={(e) => setForm({ ...form, location: e.target.value })}
              />
              <input
                className="input"
                placeholder="任课教师"
                value={form.teacher}
                onChange={(e) => setForm({ ...form, teacher: e.target.value })}
              />
              <div className="grid-2">
                <select
                  className="select"
                  value={form.weekday}
                  onChange={(e) => setForm({ ...form, weekday: Number(e.target.value) })}
                >
                  {WEEKDAYS.map((w, i) => (
                    <option key={w} value={i + 1}>
                      周{w}
                    </option>
                  ))}
                </select>
                <select
                  className="select"
                  value={form.weekType}
                  onChange={(e) => setForm({ ...form, weekType: e.target.value as WeekType })}
                >
                  <option value="all">每周</option>
                  <option value="odd">单周</option>
                  <option value="even">双周</option>
                </select>
              </div>
              <div className="grid-2">
                <input
                  type="number"
                  className="input"
                  min={1}
                  max={10}
                  value={form.startSection}
                  onChange={(e) => setForm({ ...form, startSection: Number(e.target.value) })}
                  placeholder="起始节次"
                />
                <input
                  type="number"
                  className="input"
                  min={1}
                  max={4}
                  value={form.span}
                  onChange={(e) => setForm({ ...form, span: Number(e.target.value) })}
                  placeholder="连上节数"
                />
              </div>
              <div className="grid-2">
                <input
                  type="number"
                  className="input"
                  min={1}
                  max={20}
                  value={form.startWeek}
                  onChange={(e) => setForm({ ...form, startWeek: Number(e.target.value) })}
                  placeholder="起始周"
                />
                <input
                  type="number"
                  className="input"
                  min={1}
                  max={20}
                  value={form.endWeek}
                  onChange={(e) => setForm({ ...form, endWeek: Number(e.target.value) })}
                  placeholder="结束周"
                />
              </div>
              <button type="button" className="btn btn-primary" onClick={handleSaveCourse}>
                <CalendarPlus size={15} /> {editingCourseId ? '保存修改' : '保存课程'}
              </button>
            </div>
          </div>
        </div>
      )}

      {showSync && (
        <div className="modal-backdrop" onClick={() => setShowSync(false)}>
          <div className="modal-sheet" onClick={(e) => e.stopPropagation()}>
            <h3 style={{ marginTop: 0 }}>登录南华教务</h3>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
              <input
                className="input"
                placeholder="11位学号"
                value={stuId}
                onChange={(e) => setStuId(e.target.value)}
              />
              <input
                type="password"
                className="input"
                placeholder="教务密码"
                value={stuPass}
                onChange={(e) => setStuPass(e.target.value)}
              />
              <div className="row">
                <input
                  className="input"
                  style={{ flex: 1 }}
                  placeholder="输入右侧教务验证码"
                  value={jwCaptcha}
                  onChange={(e) => setJwCaptcha(e.target.value)}
                />
                {captchaLoading ? (
                  <button
                    type="button"
                    className="btn btn-soft btn-sm"
                    style={{ height: 38, minWidth: 92 }}
                    disabled
                  >
                    加载中...
                  </button>
                ) : captchaFailed || !jwCaptchaSrc ? (
                  <button
                    type="button"
                    className="btn btn-soft btn-sm"
                    style={{ height: 38, minWidth: 92, color: 'var(--danger)' }}
                    onClick={refreshJwCaptcha}
                  >
                    加载失败·重试
                  </button>
                ) : (
                  <img
                    src={jwCaptchaSrc}
                    alt="验证码"
                    onClick={refreshJwCaptcha}
                    onError={() => setCaptchaFailed(true)}
                    style={{
                      height: 38,
                      minWidth: 92,
                      borderRadius: 10,
                      border: '1px solid rgba(60,60,67,0.12)',
                      cursor: 'pointer',
                      background: '#f8fafc',
                    }}
                  />
                )}
              </div>
              <button
                type="button"
                className="btn btn-primary"
                disabled={syncing}
                onClick={handleSyncJwzx}
              >
                {syncing ? '同步中...' : '登录并同步课表与成绩'}
              </button>
              <a
                href={state.endpoints.jwzxBaseUrl}
                target="_blank"
                rel="noreferrer"
                className="btn btn-soft"
                style={{ textDecoration: 'none' }}
              >
                打开教务网站
              </a>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
