import { Capacitor } from '@capacitor/core';
import type {
  Course,
  DeadlineTask,
  EmptyClassroom,
  EndpointConfig,
  ExamItem,
  GradeItem,
  LaundryMachine,
  LibraryAreaSeat,
  Life798Device,
} from '../types';
import { parseDeadlineMs } from './pharmacy';

const COOKIE_JAR_KEYS = {
  jwzx: 'usc_jwzx_session_v1',
  chaoxing: 'usc_chaoxing_session_v1',
} as const;

type CookieScope = keyof typeof COOKIE_JAR_KEYS;

const cookieJarCache: Record<CookieScope, string> = {
  jwzx: '',
  chaoxing: '',
};

function readCookieJar(scope: CookieScope): string {
  if (cookieJarCache[scope]) return cookieJarCache[scope];
  try {
    const val = localStorage.getItem(COOKIE_JAR_KEYS[scope]) ?? '';
    cookieJarCache[scope] = val;
    return val;
  } catch {
    return '';
  }
}

function writeCookieJar(scope: CookieScope, cookie: string): void {
  cookieJarCache[scope] = cookie;
  try {
    if (cookie) {
      localStorage.setItem(COOKIE_JAR_KEYS[scope], cookie);
    } else {
      localStorage.removeItem(COOKIE_JAR_KEYS[scope]);
    }
  } catch {
    // Ignore storage quota errors.
  }
}

/** Check whether a Chaoxing session cookie is cached locally. */
export function hasSavedChaoxingSession(): boolean {
  return Boolean(readCookieJar('chaoxing'));
}

/** Clear saved Chaoxing session cookies. */
export function clearChaoxingSession(): void {
  writeCookieJar('chaoxing', '');
}

/** Rewrite target URL through the configured Cloudflare Worker proxy on web builds. */
export function buildProxiedUrl(
  targetUrl: string,
  proxyUrl?: string,
  proxyKey?: string
): string {
  const cleanProxy = proxyUrl?.trim().replace(/\/$/, '') ?? '';
  if (!cleanProxy || Capacitor.isNativePlatform()) {
    return targetUrl;
  }
  const cleanKey = proxyKey?.trim() ?? '';
  const keyParam = cleanKey ? `&key=${encodeURIComponent(cleanKey)}` : '';
  return `${cleanProxy}/?target=${encodeURIComponent(targetUrl)}${keyParam}`;
}

/** Merge Set-Cookie or X-Proxy-Set-Cookie strings into an outgoing Cookie header. */
export function mergeCookieHeader(existing: string, setCookieRaw: string | null): string {
  const map = new Map<string, string>();
  const ingest = (raw: string) => {
    for (const seg of raw.split(';')) {
      const eq = seg.indexOf('=');
      if (eq <= 0) continue;
      const name = seg.slice(0, eq).trim();
      const val = seg.slice(eq + 1).trim();
      if (
        !name ||
        /^(path|domain|expires|max-age|httponly|secure|samesite|priority)$/i.test(name)
      ) {
        continue;
      }
      if (val) map.set(name, val);
    }
  };
  if (existing) ingest(existing);
  if (setCookieRaw) {
    for (const entry of setCookieRaw.split(/,(?=\s*[^;=,\s]+=[^;,]*)/)) {
      ingest(entry);
    }
  }
  return Array.from(map.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

async function proxyFetch(
  targetUrl: string,
  init?: RequestInit,
  proxyUrl?: string,
  proxyKey?: string,
  cookieScope: boolean | CookieScope = false
): Promise<Response> {
  const cleanProxy = proxyUrl?.trim() ?? '';
  if (!cleanProxy || Capacitor.isNativePlatform()) {
    return fetch(targetUrl, init);
  }
  const scope: CookieScope | null =
    cookieScope === true ? 'jwzx' : cookieScope ? cookieScope : null;
  const headers = new Headers(init?.headers);
  if (scope) {
    const existingCookie = readCookieJar(scope);
    if (existingCookie) headers.set('X-Proxy-Cookie', existingCookie);
  }
  if (proxyKey?.trim()) {
    headers.set('X-Proxy-Key', proxyKey.trim());
  }
  const res = await fetch(buildProxiedUrl(targetUrl, cleanProxy), {
    ...init,
    headers,
    credentials: 'omit',
  });
  if (scope) {
    const setCookie = res.headers.get('X-Proxy-Set-Cookie');
    if (setCookie) {
      const merged = mergeCookieHeader(readCookieJar(scope), setCookie);
      writeCookieJar(scope, merged);
    }
  }
  return res;
}

/** Test connectivity to the configured Cloudflare Worker proxy (`/health`). */
export async function testProxyHealth(
  proxyUrl: string,
  proxyKey?: string
): Promise<ServiceResult> {
  const clean = proxyUrl.trim().replace(/\/$/, '');
  if (!clean) {
    return { ok: false, message: '请先填写网页端转发代理 URL' };
  }
  try {
    const headers: Record<string, string> = {};
    if (proxyKey?.trim()) {
      headers['X-Proxy-Key'] = proxyKey.trim();
    }
    const res = await fetch(`${clean}/health`, { headers, cache: 'no-store' });
    const json = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
    if (res.ok && json?.ok) {
      return { ok: true, message: '转发代理连接正常，网页端可直接同步教务 / 水电 / 洗衣' };
    }
    return { ok: false, message: json?.error || `代理返回异常（HTTP ${res.status}）` };
  } catch (err) {
    return {
      ok: false,
      message: `无法连接代理：${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

export interface ServiceResult<T = unknown> {
  ok: boolean;
  needsConfig?: boolean;
  message: string;
  data?: T;
}

const COURSE_PALETTE = ['#0d9488', '#2563eb', '#7c3aed', '#d97706', '#059669', '#dc2626', '#db2777'];

function stripHtmlTags(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .trim();
}

/** Encode credentials using Qiangzhi jsxsd `base64(id)%%%base64(pwd)` scheme (from `/jsxsd/js/conwork.js`). */
export function encodeQiangzhiCredentials(username: string, password: string): string {
  return `${btoa(username)}%%%${btoa(password)}`;
}

/** Build Qiangzhi verification captcha URL (`/jsxsd/verifycode.servlet`). */
export function getJwzxCaptchaUrl(baseUrl: string, seed: number): string {
  const base = (baseUrl.trim() || 'http://jwzx.usc.edu.cn:8924').replace(/\/$/, '');
  return `${base}/jsxsd/verifycode.servlet?t=${seed}`;
}

/**
 * Fetch Qiangzhi captcha via `fetch` (CapacitorHttp on native) and convert to a DataURL
 * so `<img>` shares the exact same JSESSIONID cookie jar as `POST /jsxsd/xk/LoginToXk`.
 */
export async function fetchJwzxCaptchaDataUrl(
  baseUrl: string,
  proxyUrl?: string,
  proxyKey?: string
): Promise<string> {
  const url = getJwzxCaptchaUrl(baseUrl, Math.random());
  const fallback = buildProxiedUrl(url, proxyUrl, proxyKey);
  try {
    const res = await proxyFetch(
      url,
      { method: 'GET', credentials: 'include' },
      proxyUrl,
      proxyKey,
      true
    );
    if (!res.ok) return fallback;
    const blob = await res.blob();
    return await new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : fallback);
      reader.onerror = () => resolve(fallback);
      reader.readAsDataURL(blob);
    });
  } catch {
    return fallback;
  }
}

/** Parse Qiangzhi week expressions like "1-16(周)[01-02节]", "4,8,12(周)", or "1-15(单周)". */
export function parseQiangzhiWeeks(weekRaw: string): {
  weeks: number[];
  startWeek: number;
  endWeek: number;
  weekType: Course['weekType'];
} {
  const clean = weekRaw
    .replace(/\[[^\]]*\]/g, '')
    .replace(/[(（【]\s*\d{1,2}(?:\s*[-,、]\s*\d{1,2})*\s*节\s*[)）】]/g, '')
    .trim();
  const hasOdd = clean.includes('单');
  const hasEven = clean.includes('双');
  const weekType: Course['weekType'] =
    hasOdd && !hasEven ? 'odd' : hasEven && !hasOdd ? 'even' : 'all';

  const set = new Set<number>();
  const tokenRegex = /(\d+)(?:\s*[-~～]\s*(\d+))?/g;
  let match: RegExpExecArray | null;
  while ((match = tokenRegex.exec(clean)) !== null) {
    const start = Number(match[1]);
    const end = match[2] ? Number(match[2]) : start;
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 1 || end > 30 || start > end) {
      continue;
    }
    for (let w = start; w <= end; w++) {
      if (weekType === 'odd' && w % 2 === 0) continue;
      if (weekType === 'even' && w % 2 === 1) continue;
      set.add(w);
    }
  }

  const weeks = Array.from(set).sort((a, b) => a - b);
  return {
    weeks,
    startWeek: weeks[0] ?? 1,
    endWeek: weeks[weeks.length - 1] ?? 16,
    weekType,
  };
}

function parseQiangzhiWeekdayHeader(text: string): number | null {
  const clean = text.replace(/\s+/g, '');
  if (!clean || clean.includes('节次') || clean.includes('时间') || clean.includes('备注')) {
    return null;
  }
  if (/(?:星期日|星期天|周日|周天|^日$|^7$)/.test(clean)) return 7;
  if (/(?:星期一|周一|^一$|^1$)/.test(clean)) return 1;
  if (/(?:星期二|周二|^二$|^2$)/.test(clean)) return 2;
  if (/(?:星期三|周三|^三$|^3$)/.test(clean)) return 3;
  if (/(?:星期四|周四|^四$|^4$)/.test(clean)) return 4;
  if (/(?:星期五|周五|^五$|^5$)/.test(clean)) return 5;
  if (/(?:星期六|周六|^六$|^6$)/.test(clean)) return 6;
  return null;
}

/** Parse Qiangzhi `/jsxsd/xskb/xskb_list.do` `#kbtable` HTML into `Course[]`. */
export function parseQiangzhiScheduleHtml(html: string): Course[] {
  const tableMatch = html.match(/<table[^>]*id=["']kbtable["'][^>]*>([\s\S]*?)<\/table>/i);
  const scope = tableMatch ? tableMatch[1] : html;
  const allRows = [...scope.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)].map((m) => m[1]);

  let weekdayMap = [1, 2, 3, 4, 5, 6, 7];
  for (const rowHtml of allRows) {
    const headerCells = [...rowHtml.matchAll(/<(?:th|td)[^>]*>([\s\S]*?)<\/(?:th|td)>/gi)].map(
      (m) => parseQiangzhiWeekdayHeader(stripHtmlTags(m[1]))
    );
    const detected = headerCells.filter((w): w is number => w !== null);
    if (detected.length === 7) {
      weekdayMap = detected;
      break;
    }
  }

  const rows = allRows.filter((row) => /<td[\s>]/i.test(row));
  const courses: Course[] = [];
  let seq = 0;
  let dataRowIdx = 0;

  for (const rowHtml of rows) {
    const cells = [...rowHtml.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((m) => m[1]);
    if (cells.length < 7) continue;
    const rowLead = stripHtmlTags(rowHtml).slice(0, 12);
    if (rowLead.includes('备注') || /<td[^>]*colspan=/i.test(rowHtml)) continue;

    const currentRowIdx = dataRowIdx++;
    const dayCells = cells.length >= 8 ? cells.slice(1, 8) : cells.slice(0, 7);

    dayCells.forEach((cellHtml, dayIdx) => {
      const kbMatches = [
        ...cellHtml.matchAll(/<div[^>]*class=["'][^"']*\bkbcontent\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/gi),
      ];
      const cellContent =
        kbMatches.length > 0 ? kbMatches.map((m) => m[1]).join('\n-----\n') : cellHtml;
      const blocks = cellContent.split(/-{5,}/);
      const weekday = weekdayMap[dayIdx] ?? dayIdx + 1;

      for (const block of blocks) {
        const plain = stripHtmlTags(block);
        const lines = plain
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean);
        if (lines.length === 0) continue;

        const name = lines[0];
        if (!name || name === '&nbsp;') continue;

        const teacherMatch = block.match(/title\s*=\s*["'](?:老师|教师)["'][^>]*>([\s\S]*?)<\/font>/i);
        const weekMatch = block.match(
          /title\s*=\s*["'](?:周次\(节次\)|周次|上课周次)["'][^>]*>([\s\S]*?)<\/font>/i
        );
        const roomMatch = block.match(/title\s*=\s*["'](?:教室|上课地点)["'][^>]*>([\s\S]*?)<\/font>/i);

        const fallbackWeekLine = lines.find((l) => /\d+.*周/.test(l)) ?? '';
        const weekRaw = weekMatch ? stripHtmlTags(weekMatch[1]) : fallbackWeekLine || '1-16(周)';
        const { weeks, startWeek, endWeek, weekType } = parseQiangzhiWeeks(weekRaw);

        const secRawMatch = weekRaw.match(/[\[【(（]([0-9\-]+)\s*节[\]】)）]/);
        const secNums = secRawMatch
          ? [...secRawMatch[1].matchAll(/\d+/g)]
              .map((m) => Number(m[0]))
              .filter((n) => n >= 1 && n <= 12)
          : [];
        const startSection =
          secNums.length > 0 ? secNums[0] : Math.min(9, currentRowIdx * 2 + 1);
        const span =
          secNums.length > 0
            ? Math.max(1, secNums[secNums.length - 1] - startSection + 1)
            : 2;

        courses.push({
          id: `jw-${++seq}`,
          name,
          teacher: teacherMatch ? stripHtmlTags(teacherMatch[1]) : '待定',
          location: roomMatch ? stripHtmlTags(roomMatch[1]) : '待定',
          weekday,
          startSection,
          span,
          startWeek,
          endWeek,
          weekType,
          weeks: weeks.length > 0 ? weeks : undefined,
          color: COURSE_PALETTE[(seq - 1) % COURSE_PALETTE.length],
        });
      }
    });
  }

  return courses;
}

/** Parse Qiangzhi `/jsxsd/kscj/cjcx_list` `#dataList` HTML into `GradeItem[]`. */
export function parseQiangzhiGradesHtml(html: string): GradeItem[] {
  const tableMatch = html.match(/<table[^>]*id=["']dataList["'][^>]*>([\s\S]*?)<\/table>/i);
  const scope = tableMatch ? tableMatch[1] : html;
  const rows = [...scope.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)].map((m) => m[1]);

  const gradeWordMap: Record<string, number> = {
    优秀: 95,
    良好: 85,
    中等: 75,
    及格: 65,
    不及格: 50,
  };

  const grades: GradeItem[] = [];
  let seq = 0;

  for (const rowHtml of rows) {
    const cols = [...rowHtml.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((m) =>
      stripHtmlTags(m[1])
    );
    if (cols.length < 6) continue;

    const term = cols[1];
    const name = cols[3];
    const rawScore = cols[4];
    const credit = Number(cols[5]);
    const numericScore = rawScore in gradeWordMap ? gradeWordMap[rawScore] : Number(rawScore);

    if (!name || !Number.isFinite(credit) || credit <= 0 || !Number.isFinite(numericScore)) {
      continue;
    }

    grades.push({
      id: `jwg-${++seq}`,
      name,
      credit,
      score: numericScore,
      term: term || '当前学期',
    });
  }

  return grades;
}

/** Parse Qiangzhi `/jsxsd/xsks/xsksap_list` `#dataList` HTML into `ExamItem[]`. */
export function parseQiangzhiExamsHtml(html: string): ExamItem[] {
  const tableMatch = html.match(/<table[^>]*id=["']dataList["'][^>]*>([\s\S]*?)<\/table>/i);
  const scope = tableMatch ? tableMatch[1] : html;
  const rows = [...scope.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)].map((m) => m[1]);

  let nameCol = -1;
  let timeCol = -1;
  let locCol = -1;
  let seatCol = -1;

  for (const rowHtml of rows) {
    const ths = [...rowHtml.matchAll(/<th[^>]*>([\s\S]*?)<\/th>/gi)].map((m) =>
      stripHtmlTags(m[1])
    );
    if (ths.length === 0) continue;
    ths.forEach((h, idx) => {
      if (h.includes('课程名称') || h === '课程名') nameCol = idx;
      else if (h.includes('考试时间')) timeCol = idx;
      else if (h === '考场' || h.includes('考试地点')) locCol = idx;
      else if (h.includes('座位')) seatCol = idx;
    });
    break;
  }

  const exams: ExamItem[] = [];
  let seq = 0;

  for (const rowHtml of rows) {
    const cols = [...rowHtml.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((m) =>
      stripHtmlTags(m[1])
    );
    if (cols.length < 5) continue;

    let detectedTimeIdx = timeCol >= 0 && timeCol < cols.length ? timeCol : -1;
    let timeMatch: RegExpMatchArray | null =
      detectedTimeIdx >= 0
        ? cols[detectedTimeIdx].match(/(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})\s+(\d{1,2}:\d{2})/)
        : null;

    if (!timeMatch) {
      for (let i = 0; i < cols.length; i++) {
        const m = cols[i].match(/(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})\s+(\d{1,2}:\d{2})/);
        if (m) {
          detectedTimeIdx = i;
          timeMatch = m;
          break;
        }
      }
    }
    if (!timeMatch) continue;

    const date = `${timeMatch[1]}-${timeMatch[2].padStart(2, '0')}-${timeMatch[3].padStart(2, '0')}`;
    const [hh, mm] = timeMatch[4].split(':');
    const time = `${hh.padStart(2, '0')}:${mm}`;

    const courseName =
      nameCol >= 0 && nameCol < cols.length
        ? cols[nameCol]
        : cols[detectedTimeIdx > 0 ? detectedTimeIdx - 1 : 4] || cols[3] || '';
    if (!courseName) continue;

    const location =
      (locCol >= 0 && locCol < cols.length ? cols[locCol] : cols[detectedTimeIdx + 1]) ||
      '红湘教学楼待定';
    const seat =
      (seatCol >= 0 && seatCol < cols.length ? cols[seatCol] : cols[detectedTimeIdx + 2]) ||
      '待分配';

    exams.push({
      id: `jwe-${++seq}`,
      courseName,
      date,
      time,
      location,
      seat,
    });
  }

  return exams;
}

/**
 * Login to USC Qiangzhi academic system (`jwzx.usc.edu.cn:8924/jsxsd`) and sync courses + grades + exams.
 * In Capacitor Android/iOS, `fetch` routes through native CapacitorHttp to bypass CORS.
 */
export async function syncJwzxSchedule(
  config: EndpointConfig,
  username: string,
  password: string,
  captchaCode: string
): Promise<ServiceResult<{ courses: Course[]; grades: GradeItem[]; exams: ExamItem[] }>> {
  const base = config.jwzxBaseUrl.trim().replace(/\/$/, '');
  if (!username.trim() || !password.trim() || !captchaCode.trim()) {
    return { ok: false, message: '请输入学号、密码和验证码' };
  }
  if (!base) {
    return { ok: false, needsConfig: true, message: '请先在“校园 → 接口配置”中填写教务地址' };
  }

  try {
    const loginRes = await proxyFetch(
      `${base}/jsxsd/xk/LoginToXk`,
      {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          userAccount: username.trim(),
          userPassword: '',
          RANDOMCODE: captchaCode.trim(),
          encoded: encodeQiangzhiCredentials(username.trim(), password),
        }).toString(),
      },
      config.proxyUrl,
      config.proxyKey,
      true
    );
    const loginHtml = await loginRes.text();
    if (!loginRes.ok) {
      return { ok: false, message: `教务系统返回状态 ${loginRes.status}` };
    }
    if (
      loginHtml.includes('验证码错误') ||
      loginHtml.includes('用户名或密码错误') ||
      loginHtml.includes('LoginToXk')
    ) {
      const msgMatch = loginHtml.match(/id=["']showMsg["'][^>]*>([\s\S]*?)<\/li>/i);
      const errText = msgMatch ? stripHtmlTags(msgMatch[1]) : '';
      return { ok: false, message: errText || '教务登录失败，请检查账号密码或刷新验证码重试' };
    }

    const [kbRes, cjRes, ksRes] = await Promise.all([
      proxyFetch(
        `${base}/jsxsd/xskb/xskb_list.do`,
        { method: 'GET', credentials: 'include' },
        config.proxyUrl,
        config.proxyKey,
        true
      ),
      proxyFetch(
        `${base}/jsxsd/kscj/cjcx_list`,
        {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ kksj: '', kcxz: '', kcmc: '', xsfs: 'all' }).toString(),
        },
        config.proxyUrl,
        config.proxyKey,
        true
      ),
      proxyFetch(
        `${base}/jsxsd/xsks/xsksap_list`,
        {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ xnxqid: '', xqlb: '' }).toString(),
        },
        config.proxyUrl,
        config.proxyKey,
        true
      ).catch(() => null),
    ]);

    const [kbHtml, cjHtml, ksHtml] = await Promise.all([
      kbRes.text(),
      cjRes.text(),
      ksRes && ksRes.ok ? ksRes.text().catch(() => '') : Promise.resolve(''),
    ]);
    const courses = parseQiangzhiScheduleHtml(kbHtml);
    const grades = parseQiangzhiGradesHtml(cjHtml);
    const exams = ksHtml ? parseQiangzhiExamsHtml(ksHtml) : [];

    if (courses.length === 0 && grades.length === 0 && exams.length === 0) {
      return { ok: false, message: '已登录教务，但未解析到课表/成绩，请确认当前学期已排课' };
    }
    return {
      ok: true,
      message: `同步成功：导入 ${courses.length} 门课程、${grades.length} 条成绩、${exams.length} 场考试`,
      data: { courses, grades, exams },
    };
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      message: `无法直连 ${base}（网页预览受浏览器跨域限制，请使用打包后的 App 同步）：${detail}`,
    };
  }
}

function life798Headers(token?: string): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ApplicationType: '1,1',
    VersionCode: '3.1.9',
    'Accept-Language': 'zh-Hans-CN;q=1',
  };
  if (token?.trim()) {
    headers.Authorization = token.trim();
  }
  return headers;
}

function life798Gateway(gateway: string): string {
  return (gateway.trim() || 'https://i.ilife798.com/api/v1').replace(/\/$/, '');
}

function mapLife798Error(code: number, fallbackMsg: string): string {
  switch (code) {
    case -99:
      return '登录已过期，请重新登录慧生活 798';
    case -21:
      return '需要手机验证码登录设备控制权限（ApplicationType=1,1）';
    case -88:
      return '未签约代扣协议，请先在官方端完成一次免密签约';
    case -87:
      return '代扣签约已过期，请重新签约';
    case -52:
      return '慧生活 798 账户欠费，请先充值';
    case -20:
      return '未绑定一卡通账号，请先完成绑定';
    case -19:
      return '设备准备中，请稍后再试';
    case -82:
      return '当前设备需要先支付';
    default:
      return fallbackMsg || `请求失败（code=${code}）`;
  }
}

/** Build live captcha image URL for Life798 SMS login (stable per seed; never reloads on typing). */
export function getLife798CaptchaUrl(
  gateway: string,
  seed: number,
  proxyUrl?: string,
  proxyKey?: string
): string {
  const raw = `${life798Gateway(gateway)}/captcha/?s=${seed}&r=${seed}`;
  return buildProxiedUrl(raw, proxyUrl, proxyKey);
}

/** Request SMS verification code from Life798 (`POST /acc/login/code`). */
export async function sendLife798SmsCode(
  gateway: string,
  phone: string,
  captcha: string,
  seed: number,
  proxyUrl?: string,
  proxyKey?: string
): Promise<ServiceResult> {
  if (!/^1\d{10}$/.test(phone.trim())) {
    return { ok: false, message: '请输入正确的 11 位手机号' };
  }
  if (!captcha.trim()) {
    return { ok: false, message: '请输入图形验证码' };
  }
  try {
    const res = await proxyFetch(
      `${life798Gateway(gateway)}/acc/login/code`,
      {
        method: 'POST',
        headers: life798Headers(),
        body: JSON.stringify({ s: seed, authCode: captcha.trim(), un: phone.trim() }),
      },
      proxyUrl,
      proxyKey
    );
    const json = (await res.json()) as { code?: number; msg?: string };
    if (json.code === 0) {
      return { ok: true, message: '短信验证码已发送，请注意查收' };
    }
    return { ok: false, message: json.msg || '图形验证码错误或发送失败' };
  } catch (err) {
    return {
      ok: false,
      message: `发送验证码失败（网页端受 CORS 限制，App 内可直连）：${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

/** Sign in to Life798 using SMS code (`POST /acc/login`) and obtain `Authorization` token. */
export async function loginLife798(
  gateway: string,
  phone: string,
  smsCode: string,
  proxyUrl?: string,
  proxyKey?: string
): Promise<ServiceResult<{ token: string; uid: string }>> {
  if (!/^1\d{10}$/.test(phone.trim()) || !smsCode.trim()) {
    return { ok: false, message: '请输入手机号和短信验证码' };
  }
  try {
    const res = await proxyFetch(
      `${life798Gateway(gateway)}/acc/login`,
      {
        method: 'POST',
        headers: life798Headers(),
        body: JSON.stringify({
          openCode: '',
          un: phone.trim(),
          authCode: smsCode.trim(),
          cid: '',
        }),
      },
      proxyUrl,
      proxyKey
    );
    const json = (await res.json()) as {
      code?: number;
      msg?: string;
      data?: { al?: { token?: string; uid?: string } };
    };
    if (json.code !== 0 || !json.data?.al?.token) {
      return { ok: false, message: mapLife798Error(json.code ?? -1, json.msg || '登录失败') };
    }
    return {
      ok: true,
      message: '慧生活 798 登录成功',
      data: {
        token: json.data.al.token,
        uid: json.data.al.uid ?? '',
      },
    };
  } catch (err) {
    return {
      ok: false,
      message: `登录请求失败：${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

/** Fetch bound water/shower devices from Life798 (`GET /ui/app/master`). */
export async function fetchLife798Devices(
  config: EndpointConfig
): Promise<ServiceResult<Life798Device[]>> {
  const token = config.life798.token.trim();
  if (!token) {
    return { ok: false, needsConfig: true, message: '请先登录慧生活 798' };
  }
  try {
    const res = await proxyFetch(
      `${life798Gateway(config.life798.gateway)}/ui/app/master?`,
      {
        method: 'GET',
        headers: life798Headers(token),
      },
      config.proxyUrl,
      config.proxyKey
    );
    const json = (await res.json()) as {
      code?: number;
      msg?: string;
      data?: {
        favos?: Array<{
          id?: string;
          name?: string;
          status?: number;
          addr?: { detail?: string };
        }>;
      };
    };
    if (json.code !== 0) {
      return { ok: false, message: mapLife798Error(json.code ?? -1, json.msg || '获取设备失败') };
    }
    const devices: Life798Device[] = (json.data?.favos ?? []).map((d) => ({
      id: d.id ?? '',
      name: d.name ?? '未命名设备',
      status: Number(d.status ?? 0),
      location: d.addr?.detail ?? '',
    }));
    return { ok: true, message: `已获取 ${devices.length} 台绑定设备`, data: devices };
  } catch (err) {
    return {
      ok: false,
      message: `拉取设备失败：${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

/** Query Life798 wallet balance (`GET /acc/wallet/owner`). */
export async function fetchLife798Wallet(
  config: EndpointConfig
): Promise<ServiceResult<{ balance: number }>> {
  const token = config.life798.token.trim();
  if (!token) {
    return { ok: false, needsConfig: true, message: '请先登录慧生活 798' };
  }
  try {
    const res = await proxyFetch(
      `${life798Gateway(config.life798.gateway)}/acc/wallet/owner`,
      {
        method: 'GET',
        headers: life798Headers(token),
      },
      config.proxyUrl,
      config.proxyKey
    );
    const json = (await res.json()) as {
      code?: number;
      msg?: string;
      data?: {
        aw?: { total?: number; olCash?: number; balance?: number };
        eps?: Array<{ total?: number; olCash?: number; balance?: number }>;
      };
    };
    if (json.code !== 0) {
      return { ok: false, message: mapLife798Error(json.code ?? -1, json.msg || '查询余额失败') };
    }
    const wallet = json.data?.aw ?? json.data?.eps?.[0];
    const balance = Number(wallet?.total ?? wallet?.olCash ?? wallet?.balance ?? 0);
    return { ok: true, message: '慧生活余额已刷新', data: { balance } };
  } catch (err) {
    return {
      ok: false,
      message: `查询余额失败：${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

/**
 * Toggle Life798 water/shower valve (`GET /dev/start` & `GET /dev/end`).
 */
export async function toggleLife798Water(
  config: EndpointConfig,
  action: 'start' | 'stop'
): Promise<ServiceResult<{ action: 'start' | 'stop' }>> {
  const { gateway, token, deviceId } = config.life798;
  if (!token.trim() || !deviceId.trim()) {
    return {
      ok: false,
      needsConfig: true,
      message: '尚未登录或未绑定慧生活 798 设备，当前为本地计时模式。',
    };
  }

  try {
    const base = life798Gateway(gateway);
    const did = encodeURIComponent(deviceId.trim());
    const endpoint =
      action === 'start'
        ? `${base}/dev/start?did=${did}&upgrade=true&ptype=91&rcp=false`
        : `${base}/dev/end?did=${did}&rcp=false`;
    const res = await proxyFetch(
      endpoint,
      {
        method: 'GET',
        headers: life798Headers(token),
      },
      config.proxyUrl,
      config.proxyKey
    );
    const json = (await res.json()) as { code?: number; msg?: string };
    if (json.code !== 0) {
      return {
        ok: false,
        message: mapLife798Error(json.code ?? -1, json.msg || '水控操作失败'),
      };
    }
    return {
      ok: true,
      message: action === 'start' ? '水阀已开启 ✓' : '已停止出水并结算 ✓',
      data: { action },
    };
  } catch (err) {
    return {
      ok: false,
      message: `水控请求异常：${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

/**
 * Query Qiushi-6 dormitory electricity balance.
 */
export async function queryDormElectricity(
  config: EndpointConfig
): Promise<ServiceResult<{ kwh: number; balance: number }>> {
  const url = config.electricityUrl.trim();
  // shortcut: 求是园 6 栋电费查询接口待校内微信/H5抓包后填入，未配置时保留手动校准数值。
  if (!url) {
    return {
      ok: false,
      needsConfig: true,
      message: '尚未配置电费查询 URL，请点击数字手动更新或抓包填入接口。',
    };
  }

  try {
    const res = await proxyFetch(url, undefined, config.proxyUrl, config.proxyKey);
    if (!res.ok) return { ok: false, message: `电费接口返回 ${res.status}` };
    const json = (await res.json()) as Partial<{ kwh: number; balance: number }>;
    return {
      ok: true,
      message: '电费数据已刷新',
      data: {
        kwh: Number(json.kwh ?? 0),
        balance: Number(json.balance ?? 0),
      },
    };
  } catch (err) {
    return {
      ok: false,
      message: `电费查询失败：${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

function hyxsBaseUrl(url: string): string {
  return (url.trim() || 'https://app.fzairlines.com').replace(/\/$/, '');
}

/** Parse Huanyan Xinsheng (`washroom/query-detail`) `washList` payload into `LaundryMachine[]`. */
export function parseHyxsWashList(rawList: unknown): LaundryMachine[] {
  if (!Array.isArray(rawList)) return [];
  return rawList.map((raw, idx) => {
    const item = (raw ?? {}) as Record<string, unknown>;
    const status = Number(item.status ?? -1);
    const tipMessage = String(item.tipMessage ?? '');
    const minMatch = tipMessage.match(/(\d+)\s*分/);
    return {
      id: String(item.deviceId ?? item.id ?? `m-${idx}`),
      deviceNo: String(item.deviceNo ?? ''),
      name: String(item.name ?? item.deviceNo ?? `洗衣机 ${idx + 1}`),
      free: status === 0,
      statusName: String(item.statusName ?? (status === 0 ? '空闲' : '使用中')),
      tipMessage,
      remainMin: minMatch ? Number(minMatch[1]) : 0,
    };
  });
}

/** Request SMS verification code from Huanyan Xinsheng (`POST /access/send-verifycode`). */
export async function sendHyxsSmsCode(
  baseUrl: string,
  phone: string,
  proxyUrl?: string,
  proxyKey?: string
): Promise<ServiceResult> {
  if (!/^1\d{10}$/.test(phone.trim())) {
    return { ok: false, message: '请输入正确的 11 位手机号' };
  }
  try {
    const res = await proxyFetch(
      `${hyxsBaseUrl(baseUrl)}/access/send-verifycode`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ phone: phone.trim() }).toString(),
      },
      proxyUrl,
      proxyKey
    );
    const json = (await res.json()) as { success?: boolean; msg?: string };
    return json.success
      ? { ok: true, message: '桓延新盛验证码已发送，请查收短信' }
      : { ok: false, message: json.msg || '验证码发送失败' };
  } catch (err) {
    return {
      ok: false,
      message: `发送验证码失败：${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

/** Sign in to Huanyan Xinsheng (`POST /access/get-token`) and return `X2-AccessToken`. */
export async function loginHyxs(
  baseUrl: string,
  phone: string,
  verifyCode: string,
  proxyUrl?: string,
  proxyKey?: string
): Promise<ServiceResult<{ token: string }>> {
  if (!/^1\d{10}$/.test(phone.trim()) || !verifyCode.trim()) {
    return { ok: false, message: '请输入手机号和短信验证码' };
  }
  try {
    const res = await proxyFetch(
      `${hyxsBaseUrl(baseUrl)}/access/get-token`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          phone: phone.trim(),
          verifyCode: verifyCode.trim(),
          grant_type: 'mobileCode',
        }).toString(),
      },
      proxyUrl,
      proxyKey
    );
    const json = (await res.json()) as {
      success?: boolean;
      msg?: string;
      userObject?: { access_token?: string };
    };
    const token = json.userObject?.access_token;
    if (!json.success || !token) {
      return { ok: false, message: json.msg || '登录失败' };
    }
    return { ok: true, message: '桓延新盛登录成功', data: { token } };
  } catch (err) {
    return {
      ok: false,
      message: `登录请求失败：${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

/**
 * Query Qiushi-6 laundry machine live status (`POST /washroom/query-detail` on `app.fzairlines.com`).
 */
export async function queryLaundryStatus(
  config: EndpointConfig
): Promise<ServiceResult<LaundryMachine[]>> {
  const base = hyxsBaseUrl(config.laundryUrl);
  const token = config.laundryToken.trim();
  const fid = config.laundryRoomFid.trim() || 'WASHROOMY3EFC8FQQDQAPVLS57ALLFWK';

  if (!token) {
    return {
      ok: false,
      needsConfig: true,
      message: '请先点洗衣卡片右上角“登录”手机号获取桓延新盛 Token。',
    };
  }

  try {
    const res = await proxyFetch(
      `${base}/washroom/query-detail`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'X2-AccessToken': token,
        },
        body: new URLSearchParams({ fid }).toString(),
      },
      config.proxyUrl,
      config.proxyKey
    );
    if (!res.ok) return { ok: false, message: `洗衣机接口返回 ${res.status}` };
    const json = (await res.json()) as {
      success?: boolean;
      msg?: string;
      userObject?: { washList?: unknown; fullName?: string };
    };
    if (!json.success) {
      return {
        ok: false,
        needsConfig: true,
        message: json.msg || '桓延新盛登录已过期，请重新登录',
      };
    }
    const machines = parseHyxsWashList(json.userObject?.washList);
    return {
      ok: true,
      message: `${json.userObject?.fullName || '求是园6栋'}：已同步 ${machines.length} 台设备`,
      data: machines,
    };
  } catch (err) {
    return {
      ok: false,
      message: `洗衣房查询失败：${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

/**
 * Parse Qiangzhi `/jsxsd/kbxx/jsjy_query2` `#dataList` HTML for free classrooms.
 */
export function parseQiangzhiEmptyRoomsHtml(html: string): EmptyClassroom[] {
  const tableMatch = html.match(/<table[^>]*id=["']dataList["'][^>]*>([\s\S]*?)<\/table>/i);
  const scope = tableMatch ? tableMatch[1] : html;
  const rows = [...scope.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)].map((m) => m[1]);

  const rooms: EmptyClassroom[] = [];
  let seq = 0;

  for (const rowHtml of rows) {
    const cols = [...rowHtml.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((m) =>
      stripHtmlTags(m[1])
    );
    if (cols.length < 3) continue;

    // Standard Qiangzhi empty classroom columns: [教室名称, 教学楼/校区, 座位数, 占用情况...] or [序号, 教室名称, 教学楼, 座位数, 占用]
    const hasIndexCol = /^\d+$/.test(cols[0]) && cols.length >= 4;
    const roomName = hasIndexCol ? cols[1] : cols[0];
    const building = hasIndexCol ? cols[2] : cols[1];
    const seatsRaw = hasIndexCol ? cols[3] : cols[2];
    const statusRaw = (hasIndexCol ? cols[4] : cols[3]) ?? '';
    if (!roomName) continue;

    const free = !statusRaw || statusRaw === '空' || statusRaw.includes('空闲');
    if (!free) continue;

    const seatsNum = Number(seatsRaw);
    rooms.push({
      id: `room-${++seq}`,
      roomName,
      building: building || '教学楼',
      seats: Number.isFinite(seatsNum) && seatsNum > 0 ? seatsNum : 0,
      free: true,
    });
  }

  return rooms;
}

/**
 * Query empty classrooms on USC Qiangzhi academic system (`POST /jsxsd/kbxx/jsjy_query2`).
 */
export async function queryEmptyClassrooms(
  config: EndpointConfig,
  query: {
    week: number;
    weekday: number;
    startSection: number;
    endSection: number;
    building: string;
  }
): Promise<ServiceResult<EmptyClassroom[]>> {
  const base = config.jwzxBaseUrl.trim().replace(/\/$/, '');
  if (!base) {
    return { ok: false, needsConfig: true, message: '请先配置南华教务在线地址' };
  }

  const pad2 = (n: number) => String(n).padStart(2, '0');
  try {
    const res = await proxyFetch(
      `${base}/jsxsd/kbxx/jsjy_query2`,
      {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          typewhere: 'jszq',
          xnxqh: '',
          zc1: String(query.week),
          zc2: String(query.week),
          xq1: String(query.weekday),
          xq2: String(query.weekday),
          jc1: pad2(query.startSection),
          jc2: pad2(query.endSection),
        }).toString(),
      },
      config.proxyUrl,
      config.proxyKey,
      true
    );
    const html = await res.text();
    if (!res.ok) return { ok: false, message: `教务系统返回状态 ${res.status}` };
    if (html.includes('LoginToXk') || html.includes('RANDOMCODE')) {
      return {
        ok: false,
        needsConfig: true,
        message: '查询空教室需要先登录教务：请先去「课表 → 教务」登录同步一次以建立会话',
      };
    }

    let rooms = parseQiangzhiEmptyRoomsHtml(html);
    if (query.building && query.building !== '全部教学楼') {
      const needle = query.building.replace(/^红湘/, '');
      const filtered = rooms.filter(
        (r) => r.building.includes(needle) || r.roomName.includes(needle)
      );
      rooms = filtered;
    }

    return {
      ok: true,
      message: `找到 ${rooms.length} 间空闲教室`,
      data: rooms,
    };
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      message: `无法直连 ${base}（网页预览受 CORS 限制，打包成 App 后可用）：${detail}`,
    };
  }
}

/**
 * Parse flexible JSON list shapes from common Chinese university library seat systems.
 */
export function parseLibrarySeatList(payload: unknown): LibraryAreaSeat[] {
  let rawList: unknown[] = [];
  if (Array.isArray(payload)) {
    rawList = payload;
  } else if (payload && typeof payload === 'object') {
    const obj = payload as Record<string, unknown>;
    if (Array.isArray(obj.data)) rawList = obj.data;
    else if (Array.isArray(obj.list)) rawList = obj.list;
    else if (obj.data && typeof obj.data === 'object') {
      const inner = obj.data as Record<string, unknown>;
      if (Array.isArray(inner.list)) rawList = inner.list;
      else if (Array.isArray(inner.areas)) rawList = inner.areas;
    }
  }

  return rawList
    .map((item, idx) => {
      const rec = (item ?? {}) as Record<string, unknown>;
      const areaName = String(
        rec.areaName ?? rec.roomName ?? rec.name ?? rec.title ?? `自习区 ${idx + 1}`
      );
      const freeSeats = Number(rec.freeSeats ?? rec.free ?? rec.available ?? rec.left ?? 0);
      const totalSeats = Number(rec.totalSeats ?? rec.total ?? rec.capacity ?? 0);
      return {
        id: String(rec.id ?? rec.areaId ?? `lib-${idx}`),
        areaName,
        freeSeats: Number.isFinite(freeSeats) ? freeSeats : 0,
        totalSeats: Number.isFinite(totalSeats) ? totalSeats : 0,
      };
    })
    .filter((a) => a.areaName.trim().length > 0);
}

/**
 * Query real-time library seat availability from configured seat system URL.
 */
export async function queryLibrarySeats(
  config: EndpointConfig
): Promise<ServiceResult<LibraryAreaSeat[]>> {
  const url = config.librarySeatUrl.trim();
  const token = config.librarySeatToken.trim();
  // shortcut: 南华图书馆选座系统入口在公众号/内网终端内，未抓包配置 URL 前使用防违约倒计时与网页入口。
  if (!url) {
    return {
      ok: false,
      needsConfig: true,
      message: '尚未配置图书馆选座接口 URL，可先使用下方签到/暂离防违约倒计时或入口直达。',
    };
  }

  try {
    const headers: Record<string, string> = {};
    if (token) headers.Authorization = token;
    const res = await proxyFetch(url, { headers }, config.proxyUrl, config.proxyKey);
    if (!res.ok) return { ok: false, message: `图书馆选座接口返回 ${res.status}` };
    const json = (await res.json()) as unknown;
    const seats = parseLibrarySeatList(json);
    return { ok: true, message: `已同步 ${seats.length} 个阅览区余座`, data: seats };
  } catch (err) {
    return {
      ok: false,
      message: `图书馆选座查询失败：${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

/**
 * Trigger USC WiFi portal login request.
 */
export async function loginCampusWifi(
  config: EndpointConfig,
  username: string,
  password: string
): Promise<ServiceResult> {
  const url = config.wifiPortalUrl.trim();
  // shortcut: USC WiFi 认证页 POST URL 与字段名需连上校园网抓一次包确认。
  if (!url) {
    return {
      ok: false,
      needsConfig: true,
      message: '尚未配置 USC WiFi 认证接口 URL，请连上校园网后在“校园 → 接口配置”补充。',
    };
  }
  if (!username.trim() || !password.trim()) {
    return { ok: false, message: '请填写校园网学号与密码' };
  }

  try {
    const res = await proxyFetch(
      url,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ user: username, pass: password }).toString(),
      },
      config.proxyUrl,
      config.proxyKey
    );
    return res.ok
      ? { ok: true, message: '校园网认证请求已发送' }
      : { ok: false, message: `认证返回状态 ${res.status}` };
  } catch (err) {
    return {
      ok: false,
      message: `校园网认证失败：${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

const CX_AES_KEY = 'u2oh6Vu^HWe4_AES';

export interface ChaoxingCourseSummary {
  courseId: string;
  classId: string;
  cpi: string;
  name: string;
}

function stableSlugHash(text: string): string {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

function formatDueMsText(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function extractChaoxingTimeSnippet(block: string, plain: string): string {
  const timeBox = block.match(/<div[^>]*class=["'][^"']*time[^"']*["'][^>]*>([\s\S]*?)<\/div>/i);
  const scope = timeBox ? stripHtmlTags(timeBox[1]) : plain;
  const match = scope.match(
    /(?:剩余\s*(?:\d+\s*天\s*)?(?:\d+\s*(?:小时|时)\s*)?(?:\d+\s*分(?:钟)?)?|(?:截止|结束)(?:时间)?\s*[:：]?\s*\d{4}[-/.年]\d{1,2}[-/.月]\d{1,2}日?(?:\s+\d{1,2}:\d{2})?|\d{4}[-/.]\d{1,2}[-/.]\d{1,2}\s+\d{1,2}:\d{2}(?:\s*[~-]\s*(?:\d{4}[-/.]\d{1,2}[-/.]\d{1,2}\s+)?\d{1,2}:\d{2})?)/
  );
  return match ? match[0].replace(/\s+/g, ' ').trim() : '';
}

function extractChaoxingItemTitle(block: string, plain: string): string {
  const candidates = [
    block.match(/class=["'][^"']*overHidden[^"']*["'][^>]*>([\s\S]*?)<\/(?:p|div|span|a)>/i)?.[1],
    block.match(/<a\b[^>]*>([\s\S]*?)<\/a>/i)?.[1],
    block.match(/<p\b[^>]*>([\s\S]*?)<\/p>/i)?.[1],
  ];
  for (const raw of candidates) {
    if (!raw) continue;
    const text = stripHtmlTags(raw).replace(/\s+/g, ' ').trim();
    if (text && !/^(未交|待做|未完成|已交|已完成|待批阅|剩余)/.test(text)) {
      return text;
    }
  }
  const lines = plain
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  return (
    lines.find(
      (l) => !/^(未交|待做|未完成|待提交|已交|已完成|待批阅|剩余|还有|\d{4}[-/.])/.test(l)
    ) ??
    lines[0] ??
    ''
  );
}

/** Encrypt Chaoxing login fields using AES-128-CBC PKCS7 (`u2oh6Vu^HWe4_AES` -> Base64). */
export async function encryptChaoxingField(plain: string): Promise<string> {
  const encoder = new TextEncoder();
  const keyBytes = encoder.encode(CX_AES_KEY);
  const dataBytes = encoder.encode(plain);
  const rawBuf = keyBytes.slice().buffer as ArrayBuffer;
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    rawBuf,
    { name: 'AES-CBC' },
    false,
    ['encrypt']
  );
  const cipher = await crypto.subtle.encrypt(
    { name: 'AES-CBC', iv: rawBuf },
    cryptoKey,
    dataBytes.slice().buffer as ArrayBuffer
  );
  const out = new Uint8Array(cipher);
  let bin = '';
  for (let i = 0; i < out.length; i++) {
    bin += String.fromCharCode(out[i]);
  }
  return btoa(bin);
}

/** Parse Chaoxing `/mycourse/backclazzdata?view=json` course list JSON. */
export function parseChaoxingCoursesJson(payload: unknown): ChaoxingCourseSummary[] {
  let rawList: unknown[] = [];
  if (Array.isArray(payload)) {
    rawList = payload;
  } else if (payload && typeof payload === 'object') {
    const obj = payload as Record<string, unknown>;
    if (Array.isArray(obj.channelList)) rawList = obj.channelList;
    else if (Array.isArray(obj.data)) rawList = obj.data;
    else if (Array.isArray(obj.list)) rawList = obj.list;
  }

  const seen = new Set<string>();
  const courses: ChaoxingCourseSummary[] = [];

  for (const rawItem of rawList) {
    if (!rawItem || typeof rawItem !== 'object') continue;
    const item = rawItem as Record<string, unknown>;
    const content =
      item.content && typeof item.content === 'object'
        ? (item.content as Record<string, unknown>)
        : item;
    if (Number(content.state) === 1) continue;

    const courseWrap = content.course as Record<string, unknown> | undefined;
    const courseData = Array.isArray(courseWrap?.data)
      ? ((courseWrap!.data[0] ?? {}) as Record<string, unknown>)
      : ((courseWrap ?? {}) as Record<string, unknown>);

    const courseId = String(courseData.id ?? content.courseId ?? item.courseId ?? '').trim();
    const classId = String(
      content.id ?? content.clazzId ?? content.classId ?? item.clazzId ?? item.classId ?? ''
    ).trim();
    const cpi = String(content.cpi ?? item.cpi ?? item.key ?? '').trim();
    const name = String(courseData.name ?? content.name ?? item.name ?? '').trim();

    if (!courseId || !classId || !name) continue;
    const uniqKey = `${courseId}-${classId}`;
    if (seen.has(uniqKey)) continue;
    seen.add(uniqKey);
    courses.push({ courseId, classId, cpi, name });
  }

  return courses;
}

function extractChaoxingCoursesFromHtml(html: string): ChaoxingCourseSummary[] {
  const courses: ChaoxingCourseSummary[] = [];
  const seen = new Set<string>();
  const linkRegex =
    /<a\b[^>]*href=["'][^"']*courseid=(\d+)[^"']*clazzid=(\d+)[^"']*(?:cpi=(\d+))?[^"']*["'][^>]*>([\s\S]*?)<\/a>/gi;
  let match: RegExpExecArray | null;
  while ((match = linkRegex.exec(html)) !== null) {
    const courseId = match[1];
    const classId = match[2];
    const cpi = match[3] ?? '';
    const name = stripHtmlTags(match[4]).replace(/\s+/g, ' ').trim();
    const key = `${courseId}-${classId}`;
    if (!name || seen.has(key)) continue;
    seen.add(key);
    courses.push({ courseId, classId, cpi, name });
  }
  return courses;
}

function isUnsubmittedChaoxingItem(block: string, plain: string): boolean {
  const statusMatch = block.match(
    /class=["'][^"']*status[^"']*["'][^>]*>([\s\S]*?)<\/(?:p|span|div)>/i
  );
  const statusText = statusMatch ? stripHtmlTags(statusMatch[1]) : plain;
  const pending = /(未交|待做|未完成|待提交|待重做|进行中|待考试)/.test(statusText);
  const finished = /(已交|已完成|待批阅|已批阅|已过期|已结束)/.test(statusText);
  return pending && !finished;
}

/** Parse Chaoxing `mooc2-ans/work/stu-work` HTML for pending assignments. */
export function parseChaoxingWorksHtml(
  html: string,
  courseName: string,
  nowMs: number = Date.now()
): DeadlineTask[] {
  const liBlocks = [...html.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gi)].map((m) => m[1]);
  const blocks =
    liBlocks.length > 0
      ? liBlocks
      : [...html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map((m) => m[1]);

  const tasks: DeadlineTask[] = [];
  for (const block of blocks) {
    const plain = stripHtmlTags(block);
    if (!isUnsubmittedChaoxingItem(block, plain)) continue;
    const rawTitle = extractChaoxingItemTitle(block, plain);
    if (!rawTitle) continue;
    const title = courseName && !rawTitle.includes(courseName) ? `${courseName} · ${rawTitle}` : rawTitle;
    const timeSnippet = extractChaoxingTimeSnippet(block, plain);
    const dueAtMs = timeSnippet ? parseDeadlineMs(timeSnippet, nowMs) : undefined;
    const dueAt = dueAtMs ? formatDueMsText(dueAtMs) : timeSnippet || '待确认';

    tasks.push({
      id: `cxw-${stableSlugHash(`${title}|${dueAt}`)}`,
      title,
      source: '学习通',
      dueAt,
      dueAtMs,
      kind: 'homework',
      done: false,
    });
  }
  return tasks;
}

/** Parse Chaoxing `mooc2-ans/exam/test` HTML for pending online exams/quizzes. */
export function parseChaoxingExamsHtml(
  html: string,
  courseName: string,
  nowMs: number = Date.now()
): { deadlines: DeadlineTask[]; exams: ExamItem[] } {
  const liBlocks = [...html.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gi)].map((m) => m[1]);
  const blocks =
    liBlocks.length > 0
      ? liBlocks
      : [...html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map((m) => m[1]);

  const deadlines: DeadlineTask[] = [];
  const exams: ExamItem[] = [];

  for (const block of blocks) {
    const plain = stripHtmlTags(block);
    if (!isUnsubmittedChaoxingItem(block, plain)) continue;
    const rawTitle = extractChaoxingItemTitle(block, plain);
    if (!rawTitle) continue;
    const title = courseName && !rawTitle.includes(courseName) ? `${courseName} · ${rawTitle}` : rawTitle;
    const timeSnippet = extractChaoxingTimeSnippet(block, plain);
    const dueAtMs = timeSnippet ? parseDeadlineMs(timeSnippet, nowMs) : undefined;
    const dueAt = dueAtMs ? formatDueMsText(dueAtMs) : timeSnippet || '待确认';
    const slug = stableSlugHash(`${title}|${dueAt}`);

    deadlines.push({
      id: `cxe-${slug}`,
      title,
      source: '学习通',
      dueAt,
      dueAtMs,
      kind: 'exam',
      done: false,
    });

    if (dueAtMs) {
      const dt = new Date(dueAtMs);
      const pad = (n: number) => String(n).padStart(2, '0');
      exams.push({
        id: `cxex-${slug}`,
        courseName: title,
        date: `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`,
        time: `${pad(dt.getHours())}:${pad(dt.getMinutes())}`,
        location: '学习通线上考试',
        seat: '线上',
      });
    }
  }

  return { deadlines, exams };
}

/**
 * Login to Chaoxing (学习通) or reuse cached session, and sync all pending assignments & exams.
 */
export async function syncChaoxingTasks(
  config: EndpointConfig,
  phone?: string,
  password?: string
): Promise<ServiceResult<{ deadlines: DeadlineTask[]; exams: ExamItem[]; courseCount: number }>> {
  const cleanPhone = phone?.trim() ?? '';
  const cleanPass = password ?? '';

  try {
    if (cleanPhone && cleanPass) {
      clearChaoxingSession();
      const [encUname, encPass] = await Promise.all([
        encryptChaoxingField(cleanPhone),
        encryptChaoxingField(cleanPass),
      ]);
      const loginRes = await proxyFetch(
        'https://passport2.chaoxing.com/fanyalogin',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
            'X-Requested-With': 'XMLHttpRequest',
          },
          body: new URLSearchParams({
            fid: '-1',
            uname: encUname,
            password: encPass,
            refer: 'https://i.chaoxing.com',
            t: 'true',
            forbidotherlogin: '0',
            validate: '',
            doubleFactorLogin: '0',
            independentId: '0',
          }).toString(),
        },
        config.proxyUrl,
        config.proxyKey,
        'chaoxing'
      );

      const loginJson = (await loginRes.json().catch(() => null)) as {
        status?: boolean;
        msg?: string;
        msg2?: string;
      } | null;

      if (!loginRes.ok || !loginJson?.status) {
        return {
          ok: false,
          message:
            loginJson?.msg2 ||
            loginJson?.msg ||
            `学习通登录失败（HTTP ${loginRes.status}），请核对手机号或密码`,
        };
      }
    } else if (!hasSavedChaoxingSession()) {
      return { ok: false, needsConfig: true, message: '请先输入学习通手机号与密码登录' };
    }

    const listRes = await proxyFetch(
      'https://mooc1-api.chaoxing.com/mycourse/backclazzdata?view=json&mcode=',
      { method: 'GET' },
      config.proxyUrl,
      config.proxyKey,
      'chaoxing'
    );
    const listText = await listRes.text();
    if (
      listRes.status === 401 ||
      listText.includes('passport2.chaoxing.com/login') ||
      listText.includes('fanyalogin')
    ) {
      clearChaoxingSession();
      return { ok: false, needsConfig: true, message: '学习通登录态已过期，请重新登录' };
    }

    let courses: ChaoxingCourseSummary[] = [];
    try {
      const json = JSON.parse(listText) as unknown;
      courses = parseChaoxingCoursesJson(json);
    } catch {
      courses = extractChaoxingCoursesFromHtml(listText);
    }

    if (courses.length === 0) {
      const htmlRes = await proxyFetch(
        'https://mooc2-ans.chaoxing.com/mooc2-ans/visit/courses/list',
        { method: 'GET' },
        config.proxyUrl,
        config.proxyKey,
        'chaoxing'
      );
      const html = await htmlRes.text();
      if (html.includes('passport2.chaoxing.com/login') || html.includes('fanyalogin')) {
        clearChaoxingSession();
        return { ok: false, needsConfig: true, message: '学习通登录态已过期，请重新登录' };
      }
      courses = extractChaoxingCoursesFromHtml(html);
    }

    if (courses.length === 0) {
      return { ok: true, message: '已登录学习通，暂未发现进行中的课程', data: { deadlines: [], exams: [], courseCount: 0 } };
    }

    const targetCourses = courses.slice(0, 18);
    const allDeadlines: DeadlineTask[] = [];
    const allExams: ExamItem[] = [];
    const nowMs = Date.now();

    for (let i = 0; i < targetCourses.length; i += 4) {
      const batch = targetCourses.slice(i, i + 4);
      const batchResults = await Promise.all(
        batch.map(async (course) => {
          const qs = new URLSearchParams({
            courseId: course.courseId,
            classId: course.classId,
            cpi: course.cpi,
            ut: 's',
          }).toString();
          const [workHtml, examHtml] = await Promise.all([
            proxyFetch(
              `https://mooc2-ans.chaoxing.com/mooc2-ans/work/stu-work?${qs}`,
              { method: 'GET' },
              config.proxyUrl,
              config.proxyKey,
              'chaoxing'
            )
              .then((r) => (r.ok ? r.text() : ''))
              .catch(() => ''),
            proxyFetch(
              `https://mooc2-ans.chaoxing.com/mooc2-ans/exam/test?${qs}`,
              { method: 'GET' },
              config.proxyUrl,
              config.proxyKey,
              'chaoxing'
            )
              .then((r) => (r.ok ? r.text() : ''))
              .catch(() => ''),
          ]);
          const works = workHtml ? parseChaoxingWorksHtml(workHtml, course.name, nowMs) : [];
          const ex = examHtml
            ? parseChaoxingExamsHtml(examHtml, course.name, nowMs)
            : { deadlines: [], exams: [] };
          return { works, ex };
        })
      );

      for (const item of batchResults) {
        allDeadlines.push(...item.works, ...item.ex.deadlines);
        allExams.push(...item.ex.exams);
      }
    }

    const ddlSeen = new Set<string>();
    const dedupDeadlines = allDeadlines
      .filter((d) => {
        const key = `${d.title}|${d.dueAt}`;
        if (ddlSeen.has(key)) return false;
        ddlSeen.add(key);
        return true;
      })
      .sort((a, b) => (a.dueAtMs ?? Infinity) - (b.dueAtMs ?? Infinity));

    const examSeen = new Set<string>();
    const dedupExams = allExams
      .filter((ex) => {
        const key = `${ex.courseName}|${ex.date}|${ex.time}`;
        if (examSeen.has(key)) return false;
        examSeen.add(key);
        return true;
      })
      .sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`));

    return {
      ok: true,
      message: `学习通同步完成：扫描 ${targetCourses.length} 门课，找到 ${dedupDeadlines.length} 项待办作业/测验`,
      data: {
        deadlines: dedupDeadlines,
        exams: dedupExams,
        courseCount: targetCourses.length,
      },
    };
  } catch (err) {
    return {
      ok: false,
      message: `学习通同步失败：${err instanceof Error ? err.message : String(err)}`,
    };
  }
}
