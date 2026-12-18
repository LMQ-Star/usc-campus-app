import type { Course } from '../types';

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

    let firstWeek = course.startWeek;
    if (course.weekType === 'odd' && firstWeek % 2 === 0) firstWeek += 1;
    if (course.weekType === 'even' && firstWeek % 2 === 1) firstWeek += 1;
    if (firstWeek > course.endWeek) continue;

    const firstDate = new Date(baseMonday);
    firstDate.setDate(baseMonday.getDate() + (firstWeek - 1) * 7 + (course.weekday - 1));

    const interval = course.weekType === 'all' ? 1 : 2;
    const count = Math.floor((course.endWeek - firstWeek) / interval) + 1;

    const checklist = getLabChecklist(course.name);
    const descParts = [`任课教师: ${course.teacher}`, `第${course.startWeek}-${course.endWeek}周`];
    if (checklist.length > 0) {
      descParts.push(`实验准备: ${checklist.join('、')}`);
    }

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
      `DESCRIPTION:${escapeIcsText(checklist.length > 0 ? `实验课提醒: 请带${checklist.slice(0, 3).join('、')}` : `即将上课: ${course.name} @ ${course.location}`)}`,
      'END:VALARM',
      'END:VEVENT'
    );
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
