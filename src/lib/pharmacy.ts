import type { Course, DeadlineTask, ExamItem } from '../types';

export const SECTION_TIMES: Record<number, { start: string; end: string }> = {
  1: { start: '08:00', end: '08:45' },
  2: { start: '08:55', end: '09:40' },
  3: { start: '10:00', end: '10:45' },
  4: { start: '10:55', end: '11:40' },
  5: { start: '14:00', end: '14:45' },
  6: { start: '14:55', end: '15:40' },
  7: { start: '16:00', end: '16:45' },
  8: { start: '16:55', end: '17:40' },
  9: { start: '19:00', end: '19:45' },
  10: { start: '19:55', end: '20:40' },
};

const LAB_KEYWORDS = ['实验', '实训', '解剖', '药理', '制剂'];

/** Detect Pharmacy and medical lab/practical courses. */
export function isLabCourse(name: string): boolean {
  return LAB_KEYWORDS.some((kw) => name.includes(kw));
}

/** Return standard preparation checklist items for Pharmacy lab courses. */
export function getLabChecklist(name: string): string[] {
  if (!isLabCourse(name)) return [];
  return ['白大褂', '实验预习报告', '护目镜/一次性手套', '实验记录本'];
}

export interface SmartHomeSchedule {
  week: number;
  weekday: number;
  isTomorrow: boolean;
  courses: Course[];
}

function parseHHMMToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
}

/**
 * Show today's courses by default; switch automatically to tomorrow's schedule
 * once today's last class has ended (or after 21:00 if today has no classes).
 */
export function getSmartHomeSchedule(
  courses: Course[],
  currentWeek: number,
  now: Date = new Date(),
  forceTomorrow: boolean | null = null
): SmartHomeSchedule {
  const jsDay = now.getDay();
  const todayWeekday = jsDay === 0 ? 7 : jsDay;
  const nowMinutes = now.getHours() * 60 + now.getMinutes();

  const todayCourses = courses
    .filter((c) => isCourseInWeek(c, currentWeek) && c.weekday === todayWeekday)
    .sort((a, b) => a.startSection - b.startSection);

  let autoTomorrow = false;
  if (todayCourses.length > 0) {
    const lastEndMinutes = Math.max(
      ...todayCourses.map((c) => {
        const endSection = Math.min(10, c.startSection + c.span - 1);
        return parseHHMMToMinutes(SECTION_TIMES[endSection]?.end ?? '20:40');
      })
    );
    autoTomorrow = nowMinutes >= lastEndMinutes;
  } else {
    autoTomorrow = nowMinutes >= 21 * 60;
  }

  const showTomorrow = typeof forceTomorrow === 'boolean' ? forceTomorrow : autoTomorrow;
  if (!showTomorrow) {
    return {
      week: currentWeek,
      weekday: todayWeekday,
      isTomorrow: false,
      courses: todayCourses,
    };
  }

  const nextWeekday = todayWeekday === 7 ? 1 : todayWeekday + 1;
  const nextWeek = todayWeekday === 7 ? Math.min(20, currentWeek + 1) : currentWeek;
  const tomorrowCourses = courses
    .filter((c) => isCourseInWeek(c, nextWeek) && c.weekday === nextWeekday)
    .sort((a, b) => a.startSection - b.startSection);

  return {
    week: nextWeek,
    weekday: nextWeekday,
    isTomorrow: true,
    courses: tomorrowCourses,
  };
}

/** Check whether a course occurs on the given teaching week. */
export function isCourseInWeek(course: Course, week: number): boolean {
  if (Array.isArray(course.weeks) && course.weeks.length > 0) {
    return course.weeks.includes(week);
  }
  if (week < course.startWeek || week > course.endWeek) return false;
  if (course.weekType === 'odd') return week % 2 === 1;
  if (course.weekType === 'even') return week % 2 === 0;
  return true;
}

const CARRIERS = [
  '菜鸟驿站',
  '菜鸟',
  '京东',
  '顺丰',
  '中通',
  '圆通',
  '韵达',
  '申通',
  '极兔',
  'EMS',
  '邮政',
];

function detectCarrier(segment: string): string {
  for (const c of CARRIERS) {
    if (segment.includes(c)) {
      return c === '菜鸟' ? '菜鸟驿站' : c;
    }
  }
  return '校园快递';
}

function detectStation(segment: string, carrier: string): string {
  const stationMatch = segment.match(
    /(红湘[^，。,\s]{0,8}(?:驿站|快递超市|快递点|菜鸟|顺丰点|智能柜)|(?:求是园|菜鸟驿站|快递超市|丰巢柜|智能柜)[^，。,\s]{0,6})/
  );
  if (stationMatch) return stationMatch[1];
  if (carrier === '菜鸟驿站') return '红湘菜鸟驿站';
  if (carrier === '顺丰') return '红湘顺丰点';
  return '红湘校内快递点';
}

/** Extract pickup codes from pasted Chinese campus SMS or clipboard snippets. */
export function extractPickupCodes(
  text: string
): Array<{ carrier: string; code: string; station: string }> {
  const results: Array<{ carrier: string; code: string; station: string }> = [];
  const seen = new Set<string>();
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  for (const line of lines) {
    const carrier = detectCarrier(line);
    const station = detectStation(line, carrier);

    const shelfMatches = line.match(
      /(?<![A-Za-z0-9-])(?:[A-Za-z0-9]{1,4}-){1,3}[0-9]{1,6}(?![A-Za-z0-9-])/g
    );
    if (shelfMatches) {
      for (const code of shelfMatches) {
        if (!seen.has(code)) {
          seen.add(code);
          results.push({ carrier, code, station });
        }
      }
    }

    const kwRegex = /(?:取件码|提货码|取货码|取货凭证|凭码)\s*[:：]?\s*([A-Za-z0-9-]{4,16})/g;
    let match: RegExpExecArray | null;
    while ((match = kwRegex.exec(line)) !== null) {
      const code = match[1];
      if (!seen.has(code)) {
        seen.add(code);
        results.push({ carrier, code, station });
      }
    }
  }

  return results;
}

function formatIcsDate(date: Date, hhmm: string): string {
  const [hh, mm] = hhmm.split(':');
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}${m}${d}T${hh}${mm}00`;
}

function escapeIcsText(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function formatIcsDateTime(date: Date): string {
  return `${date.getFullYear()}${pad2(date.getMonth() + 1)}${pad2(date.getDate())}T${pad2(date.getHours())}${pad2(date.getMinutes())}00`;
}

/** Parse relative ("剩余 1天2小时") or absolute date text into local epoch ms. */
export function parseDeadlineMs(text: string, nowMs: number = Date.now()): number | undefined {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return undefined;

  const rel = clean.match(
    /(?:剩余|还有)\s*(?:(\d+)\s*天)?\s*(?:(\d+)\s*(?:小时|时))?\s*(?:(\d+)\s*分(?:钟)?)?/
  );
  if (rel && (rel[1] || rel[2] || rel[3])) {
    const days = Number(rel[1] ?? 0);
    const hours = Number(rel[2] ?? 0);
    const mins = Number(rel[3] ?? 0);
    return nowMs + ((days * 24 + hours) * 60 + mins) * 60_000;
  }

  const fullDt = clean.match(
    /(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?(?:[T\s]+(\d{1,2}):(\d{2}))?/
  );
  if (fullDt) {
    const y = Number(fullDt[1]);
    const m = Number(fullDt[2]);
    const d = Number(fullDt[3]);
    const hh = fullDt[4] ? Number(fullDt[4]) : 23;
    const mm = fullDt[5] ? Number(fullDt[5]) : 59;
    const ts = new Date(y, m - 1, d, hh, mm, 0).getTime();
    return Number.isFinite(ts) ? ts : undefined;
  }

  const md = clean.match(
    /(?:^|[^\d])(\d{1,2})[-/.月](\d{1,2})日?(?:\s+(\d{1,2}):(\d{2}))?/
  );
  if (md) {
    const now = new Date(nowMs);
    const m = Number(md[1]);
    const d = Number(md[2]);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      const hh = md[3] ? Number(md[3]) : 23;
      const mm = md[4] ? Number(md[4]) : 59;
      let candidate = new Date(now.getFullYear(), m - 1, d, hh, mm, 0).getTime();
      if (nowMs - candidate > 180 * 86_400_000) {
        candidate = new Date(now.getFullYear() + 1, m - 1, d, hh, mm, 0).getTime();
      }
      return Number.isFinite(candidate) ? candidate : undefined;
    }
  }

  return undefined;
}

/** Format countdown badge label and 24-hour urgency status from a deadline timestamp. */
export function formatCountdown(
  dueAtMs: number,
  nowMs: number = Date.now()
): { label: string; urgent: boolean; expired: boolean } {
  const diff = dueAtMs - nowMs;
  if (diff <= 0) {
    return { label: '已截止', urgent: false, expired: true };
  }
  const urgent = diff <= 24 * 3_600_000;
  const totalMins = Math.max(1, Math.ceil(diff / 60_000));
  if (totalMins < 60) {
    return { label: `剩 ${totalMins} 分钟`, urgent: true, expired: false };
  }
  const totalHours = Math.floor(totalMins / 60);
  const remMins = totalMins % 60;
  if (totalHours < 24) {
    return {
      label: `剩 ${totalHours}小时${remMins > 0 ? `${remMins}分` : ''}`,
      urgent: true,
      expired: false,
    };
  }
  const days = Math.floor(totalHours / 24);
  const remHours = totalHours % 24;
  return {
    label: `剩 ${days}天${remHours > 0 ? `${remHours}小时` : ''}`,
    urgent,
    expired: false,
  };
}

/** Find today's next upcoming class relative to the current clock. */
export function getNextUpcomingClass(
  courses: Course[],
  currentWeek: number,
  now: Date = new Date()
): { course: Course; minutesUntil: number; startClock: string; endClock: string } | null {
  const jsDay = now.getDay();
  const todayWeekday = jsDay === 0 ? 7 : jsDay;
  const nowMinutes = now.getHours() * 60 + now.getMinutes();

  const upcoming = courses
    .filter((c) => isCourseInWeek(c, currentWeek) && c.weekday === todayWeekday)
    .sort((a, b) => a.startSection - b.startSection);

  for (const course of upcoming) {
    const startClock = SECTION_TIMES[course.startSection]?.start ?? '08:00';
    const startMin = parseHHMMToMinutes(startClock);
    if (startMin > nowMinutes) {
      const endSection = Math.min(10, course.startSection + Math.max(1, course.span) - 1);
      const endClock = SECTION_TIMES[endSection]?.end ?? '09:40';
      return {
        course,
        minutesUntil: startMin - nowMinutes,
        startClock,
        endClock,
      };
    }
  }
  return null;
}

/** Generate RFC 5545 .ics calendar reminders for pending deadlines and exams (with 24h + 2h alarms). */
export function exportRemindersToICS(deadlines: DeadlineTask[], exams: ExamItem[]): string {
  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//USC Campus Companion//Qiushi6 Reminders//ZH',
    'CALSCALE:GREGORIAN',
    'X-WR-CALNAME:南华作业与考试提醒',
    'X-WR-TIMEZONE:Asia/Shanghai',
  ];

  const appendAlarm = (prefix: string, trigger: string, text: string) => {
    lines.push(
      'BEGIN:VALARM',
      `TRIGGER:${trigger}`,
      'ACTION:DISPLAY',
      `DESCRIPTION:${escapeIcsText(`${prefix}${text}`)}`,
      'END:VALARM'
    );
  };

  for (const task of deadlines) {
    if (task.done || !task.dueAtMs || !Number.isFinite(task.dueAtMs)) continue;
    const dueDate = new Date(task.dueAtMs);
    const endDate = new Date(task.dueAtMs + 30 * 60_000);
    const label = task.kind === 'exam' ? `考试 · ${task.title}` : `作业DDL · ${task.title}`;
    lines.push(
      'BEGIN:VEVENT',
      `UID:usc-ddl-${task.id}@qiushi6.cn`,
      `SUMMARY:${escapeIcsText(label)}`,
      `DESCRIPTION:${escapeIcsText(`来源: ${task.source} | 截止: ${task.dueAt}`)}`,
      `DTSTART;TZID=Asia/Shanghai:${formatIcsDateTime(dueDate)}`,
      `DTEND;TZID=Asia/Shanghai:${formatIcsDateTime(endDate)}`
    );
    appendAlarm('还有24小时截止: ', '-PT24H', task.title);
    appendAlarm('还有2小时截止: ', '-PT2H', task.title);
    lines.push('END:VEVENT');
  }

  for (const exam of exams) {
    const baseDate = parseYmdLocal(exam.date);
    if (!baseDate) continue;
    const hm = exam.time.match(/(\d{1,2}):(\d{2})/);
    const hh = hm ? Number(hm[1]) : 9;
    const mm = hm ? Number(hm[2]) : 0;
    const startDt = new Date(baseDate.getFullYear(), baseDate.getMonth(), baseDate.getDate(), hh, mm, 0);
    const endDt = new Date(startDt.getTime() + 120 * 60_000);
    const loc = `${exam.location || '红湘教学楼'}${exam.seat ? ` · 座号 ${exam.seat}` : ''}`;
    lines.push(
      'BEGIN:VEVENT',
      `UID:usc-exam-${exam.id}@qiushi6.cn`,
      `SUMMARY:${escapeIcsText(`考试 · ${exam.courseName}`)}`,
      `LOCATION:${escapeIcsText(loc)}`,
      `DESCRIPTION:${escapeIcsText(`${exam.date} ${exam.time} | ${loc}`)}`,
      `DTSTART;TZID=Asia/Shanghai:${formatIcsDateTime(startDt)}`,
      `DTEND;TZID=Asia/Shanghai:${formatIcsDateTime(endDt)}`
    );
    appendAlarm('明日考试提醒: ', '-PT24H', `${exam.courseName} @ ${loc}`);
    appendAlarm('2小时后开考: ', '-PT2H', `${exam.courseName} @ ${loc}`);
    lines.push('END:VEVENT');
  }

  lines.push('END:VCALENDAR');
  return lines.join('\r\n');
}

/** Share or download an .ics file on iOS/Android/Desktop browsers cleanly. */
export async function shareOrDownloadICS(
  ics: string,
  filename: string,
  title: string
): Promise<string> {
  if (typeof File !== 'undefined' && typeof navigator !== 'undefined' && navigator.share) {
    const file = new File([ics], filename, { type: 'text/calendar;charset=utf-8' });
    if (!navigator.canShare || navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title });
        return '已调起系统分享，轻点「添加到日历」即可开启提前24h+2h提醒';
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') return '';
      }
    }
  }

  if (typeof document !== 'undefined') {
    const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }
  if (typeof navigator !== 'undefined') {
    navigator.clipboard?.writeText(ics).catch(() => {});
  }
  return `已生成 ${filename}，轻点打开即可导入日历（含24h+2h提醒）`;
}

/** Generate an RFC 5545 .ics calendar string for 1-tap import into Apple/Android Calendar. */
export function exportCoursesToICS(courses: Course[], semesterStartDate: string): string {
  const [year, month, day] = semesterStartDate.split('-').map(Number);
  const baseMonday = new Date(year, (month || 9) - 1, day || 1);

  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//USC Campus Companion//Qiushi6 Pharmacy//ZH',
    'CALSCALE:GREGORIAN',
    'X-WR-CALNAME:南华大学课表',
    'X-WR-TIMEZONE:Asia/Shanghai',
  ];

  for (const course of courses) {
    const startClock = SECTION_TIMES[course.startSection]?.start ?? '08:00';
    const endIdx = Math.min(10, course.startSection + Math.max(1, course.span) - 1);
    const endClock = SECTION_TIMES[endIdx]?.end ?? '09:40';

    const checklist = getLabChecklist(course.name);
    const weekLabel =
      Array.isArray(course.weeks) && course.weeks.length > 0
        ? `第${course.weeks.join(',')}周`
        : `第${course.startWeek}-${course.endWeek}周`;
    const descParts = [`任课教师: ${course.teacher}`, weekLabel];
    if (checklist.length > 0) {
      descParts.push(`实验准备: ${checklist.join('、')}`);
    }
    const alarmDesc =
      checklist.length > 0
        ? `实验课提醒: 请带${checklist.slice(0, 3).join('、')}`
        : `即将上课: ${course.name} @ ${course.location}`;

    const interval = course.weekType === 'all' ? 1 : 2;
    let firstWeek = course.startWeek;
    if (course.weekType === 'odd' && firstWeek % 2 === 0) firstWeek += 1;
    if (course.weekType === 'even' && firstWeek % 2 === 1) firstWeek += 1;

    const expectedContinuous: number[] = [];
    for (let w = firstWeek; w <= course.endWeek; w += interval) {
      expectedContinuous.push(w);
    }
    const explicitWeeks =
      Array.isArray(course.weeks) && course.weeks.length > 0 ? course.weeks : null;
    const isContinuousMatch =
      !explicitWeeks ||
      (explicitWeeks.length === expectedContinuous.length &&
        explicitWeeks.every((w, idx) => w === expectedContinuous[idx]));

    if (isContinuousMatch) {
      if (firstWeek > course.endWeek) continue;
      const firstDate = new Date(baseMonday);
      firstDate.setDate(baseMonday.getDate() + (firstWeek - 1) * 7 + (course.weekday - 1));
      const count = Math.floor((course.endWeek - firstWeek) / interval) + 1;
      lines.push(
        'BEGIN:VEVENT',
        `UID:usc-${course.id}@qiushi6.cn`,
        `SUMMARY:${escapeIcsText(course.name)}`,
        `LOCATION:${escapeIcsText(course.location)}`,
        `DESCRIPTION:${escapeIcsText(descParts.join(' | '))}`,
        `DTSTART;TZID=Asia/Shanghai:${formatIcsDate(firstDate, startClock)}`,
        `DTEND;TZID=Asia/Shanghai:${formatIcsDate(firstDate, endClock)}`,
        `RRULE:FREQ=WEEKLY;INTERVAL=${interval};COUNT=${count}`,
        'BEGIN:VALARM',
        'TRIGGER:-PT30M',
        'ACTION:DISPLAY',
        `DESCRIPTION:${escapeIcsText(alarmDesc)}`,
        'END:VALARM',
        'END:VEVENT'
      );
    } else if (explicitWeeks) {
      for (const w of explicitWeeks) {
        const eventDate = new Date(baseMonday);
        eventDate.setDate(baseMonday.getDate() + (w - 1) * 7 + (course.weekday - 1));
        lines.push(
          'BEGIN:VEVENT',
          `UID:usc-${course.id}-w${w}@qiushi6.cn`,
          `SUMMARY:${escapeIcsText(course.name)}`,
          `LOCATION:${escapeIcsText(course.location)}`,
          `DESCRIPTION:${escapeIcsText(descParts.join(' | '))}`,
          `DTSTART;TZID=Asia/Shanghai:${formatIcsDate(eventDate, startClock)}`,
          `DTEND;TZID=Asia/Shanghai:${formatIcsDate(eventDate, endClock)}`,
          'BEGIN:VALARM',
          'TRIGGER:-PT30M',
          'ACTION:DISPLAY',
          `DESCRIPTION:${escapeIcsText(alarmDesc)}`,
          'END:VALARM',
          'END:VEVENT'
        );
      }
    }
  }

  lines.push('END:VCALENDAR');
  return lines.join('\r\n');
}

function parseYmdLocal(ymd: string): Date | null {
  const parts = ymd.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return null;
  const [y, m, d] = parts;
  return new Date(y, m - 1, d);
}

/** Calculate teaching week number (clamped 1..20) from semester Monday date. */
export function calculateCurrentWeek(semesterStartDate: string, now: Date = new Date()): number {
  const start = parseYmdLocal(semesterStartDate);
  if (!start) return 1;
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const diffDays = Math.floor((today.getTime() - start.getTime()) / 86_400_000);
  if (diffDays < 0) return 1;
  return Math.min(20, Math.floor(diffDays / 7) + 1);
}

/** Compute calendar days remaining until examDate (0 = today, negative = passed). */
export function daysUntilExam(examDate: string, now: Date = new Date()): number {
  const target = parseYmdLocal(examDate);
  if (!target) return 0;
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((target.getTime() - today.getTime()) / 86_400_000);
}

/** Extract API URL and Authorization/Token header from a Reqable or DevTools cURL string. */
export function parseCurlCommand(curlText: string): { url: string; token: string } | null {
  const normalized = curlText.replace(/\\\r?\n/g, ' ').replace(/\^\r?\n/g, ' ').trim();
  if (!normalized) return null;

  const urlMatch = normalized.match(/https?:\/\/[^\s'"]+/i);
  if (!urlMatch) return null;

  let token = '';
  let cookieVal = '';
  const headerRegex = /(?:-H|--header)\s+(?:'([^']*)'|"([^"]*)")/g;
  let match: RegExpExecArray | null;
  while ((match = headerRegex.exec(normalized)) !== null) {
    const rawHeader = match[1] ?? match[2] ?? '';
    const colon = rawHeader.indexOf(':');
    if (colon <= 0) continue;
    const key = rawHeader.slice(0, colon).trim().toLowerCase();
    const val = rawHeader.slice(colon + 1).trim();
    if (
      key === 'authorization' ||
      key === 'x2-accesstoken' ||
      key === 'token' ||
      key === 'x-token'
    ) {
      token = val;
      break;
    }
    if (key === 'cookie' && !cookieVal) {
      cookieVal = val;
    }
  }

  if (!token && !cookieVal) {
    const cookieFlag = normalized.match(/(?:^|\s)(?:-b|--cookie)\s+(?:'([^']*)'|"([^"]*)")/);
    if (cookieFlag) {
      cookieVal = (cookieFlag[1] ?? cookieFlag[2] ?? '').trim();
    }
  }

  return { url: urlMatch[0], token: token || cookieVal };
}
