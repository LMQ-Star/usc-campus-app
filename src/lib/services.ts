import { Capacitor } from '@capacitor/core';
import type {
  Course,
  EmptyClassroom,
  EndpointConfig,
  GradeItem,
  LaundryMachine,
  LibraryAreaSeat,
  Life798Device,
} from '../types';

const JWZX_COOKIE_KEY = 'usc_jwzx_session_v1';
let jwzxProxyCookie = '';

function readSavedJwzxCookie(): string {
  try {
    return localStorage.getItem(JWZX_COOKIE_KEY) ?? '';
  } catch {
    return '';
  }
}

function writeSavedJwzxCookie(cookie: string): void {
  try {
    localStorage.setItem(JWZX_COOKIE_KEY, cookie);
  } catch {
    // Ignore storage quota errors.
  }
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
  useJwzxCookie = false
): Promise<Response> {
  const cleanProxy = proxyUrl?.trim() ?? '';
  if (!cleanProxy || Capacitor.isNativePlatform()) {
    return fetch(targetUrl, init);
  }
  const headers = new Headers(init?.headers);
  if (useJwzxCookie) {
    if (!jwzxProxyCookie) jwzxProxyCookie = readSavedJwzxCookie();
    if (jwzxProxyCookie) headers.set('X-Proxy-Cookie', jwzxProxyCookie);
  }
  if (proxyKey?.trim()) {
    headers.set('X-Proxy-Key', proxyKey.trim());
  }
  const res = await fetch(buildProxiedUrl(targetUrl, cleanProxy), {
    ...init,
    headers,
    credentials: 'omit',
  });
  if (useJwzxCookie) {
    const setCookie = res.headers.get('X-Proxy-Set-Cookie');
    if (setCookie) {
      jwzxProxyCookie = mergeCookieHeader(jwzxProxyCookie, setCookie);
      writeSavedJwzxCookie(jwzxProxyCookie);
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

/** Parse Qiangzhi `/jsxsd/xskb/xskb_list.do` `#kbtable` HTML into `Course[]`. */
export function parseQiangzhiScheduleHtml(html: string): Course[] {
  const tableMatch = html.match(/<table[^>]*id=["']kbtable["'][^>]*>([\s\S]*?)<\/table>/i);
  const scope = tableMatch ? tableMatch[1] : html;
  const rows = [...scope.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)]
    .map((m) => m[1])
    .filter((row) => /<td[\s>]/i.test(row));

  const courses: Course[] = [];
  let seq = 0;

  rows.forEach((rowHtml, rowIdx) => {
    const cells = [...rowHtml.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((m) => m[1]);
    cells.slice(0, 7).forEach((cellHtml, dayIdx) => {
      const divMatch = cellHtml.match(/<div[^>]*class=["'][^"']*kbcontent[^"']*["'][^>]*>([\s\S]*?)<\/div>/i);
      const cellContent = divMatch ? divMatch[1] : cellHtml;
      const blocks = cellContent.split(/-{5,}/);

      for (const block of blocks) {
        const plain = stripHtmlTags(block);
        const lines = plain
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean);
        if (lines.length === 0) continue;

        const name = lines[0];
        if (!name || name === '&nbsp;') continue;

        const teacherMatch = block.match(/title=["']老师["'][^>]*>([\s\S]*?)<\/font>/i);
        const weekMatch = block.match(/title=["']周次\(节次\)["'][^>]*>([\s\S]*?)<\/font>/i);
        const roomMatch = block.match(/title=["']教室["'][^>]*>([\s\S]*?)<\/font>/i);

        const weekRaw = weekMatch ? stripHtmlTags(weekMatch[1]) : '1-16(周)';
        const nums = weekRaw.match(/(\d+)(?:\s*[-~]\s*(\d+))?/);
        const startWeek = nums ? Number(nums[1]) : 1;
        const endWeek = nums && nums[2] ? Number(nums[2]) : startWeek;
        const weekType = weekRaw.includes('单') ? 'odd' : weekRaw.includes('双') ? 'even' : 'all';

        const secMatch = weekRaw.match(/\[(\d{1,2})(?:-(\d{1,2}))?节\]/);
        const startSection = secMatch ? Number(secMatch[1]) : Math.min(9, rowIdx * 2 + 1);
        const span = secMatch && secMatch[2] ? Math.max(1, Number(secMatch[2]) - startSection + 1) : 2;

        courses.push({
          id: `jw-${++seq}`,
          name,
          teacher: teacherMatch ? stripHtmlTags(teacherMatch[1]) : '待定',
          location: roomMatch ? stripHtmlTags(roomMatch[1]) : '待定',
          weekday: dayIdx + 1,
          startSection,
          span,
          startWeek,
          endWeek,
          weekType,
          color: COURSE_PALETTE[(seq - 1) % COURSE_PALETTE.length],
        });
      }
    });
  });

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

/**
 * Login to USC Qiangzhi academic system (`jwzx.usc.edu.cn:8924/jsxsd`) and sync courses + grades.
 * In Capacitor Android/iOS, `fetch` routes through native CapacitorHttp to bypass CORS.
 */
export async function syncJwzxSchedule(
  config: EndpointConfig,
  username: string,
  password: string,
  captchaCode: string
): Promise<ServiceResult<{ courses: Course[]; grades: GradeItem[] }>> {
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

    const [kbRes, cjRes] = await Promise.all([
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
    ]);

    const [kbHtml, cjHtml] = await Promise.all([kbRes.text(), cjRes.text()]);
    const courses = parseQiangzhiScheduleHtml(kbHtml);
    const grades = parseQiangzhiGradesHtml(cjHtml);

    if (courses.length === 0 && grades.length === 0) {
      return { ok: false, message: '已登录教务，但未解析到课表/成绩，请确认当前学期已排课' };
    }
    return {
      ok: true,
      message: `同步成功：导入 ${courses.length} 门课程、${grades.length} 条成绩`,
      data: { courses, grades },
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

/** Build live captcha image URL for Life798 SMS login. */
export function getLife798CaptchaUrl(
  gateway: string,
  seed: number,
  proxyUrl?: string,
  proxyKey?: string
): string {
  const raw = `${life798Gateway(gateway)}/captcha/?s=${seed}&r=${Date.now()}`;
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
