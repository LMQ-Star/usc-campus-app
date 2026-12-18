const ALLOWED_EXACT_HOSTS = new Set([
  'i.ilife798.com',
  'app.fzairlines.com',
  'jwzx.usc.edu.cn',
  'cas.usc.edu.cn',
  'usc.edu.cn',
  'chaoxing.com',
]);

const FORWARDED_REQ_HEADERS = [
  'content-type',
  'authorization',
  'applicationtype',
  'versioncode',
  'accept-language',
  'x2-accesstoken',
  'x-requested-with',
];

function isAllowedHost(hostname) {
  const host = String(hostname || '').toLowerCase();
  return (
    ALLOWED_EXACT_HOSTS.has(host) ||
    host.endsWith('.usc.edu.cn') ||
    host.endsWith('.chaoxing.com')
  );
}

function buildCorsHeaders(request, env) {
  const origin = request.headers.get('Origin') || '';
  const customAllowed = env?.ALLOWED_ORIGIN ? String(env.ALLOWED_ORIGIN).trim() : '';
  const isLocal = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin);
  const isAllowedOrigin =
    origin === 'https://lmq-star.github.io' ||
    isLocal ||
    (Boolean(customAllowed) && (customAllowed === '*' || origin === customAllowed));

  const allowOrigin = !origin
    ? '*'
    : isAllowedOrigin
      ? origin
      : customAllowed || 'https://lmq-star.github.io';

  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers':
      'Content-Type, Authorization, ApplicationType, VersionCode, Accept-Language, X2-AccessToken, X-Requested-With, X-Proxy-Cookie, X-Proxy-Key',
    'Access-Control-Expose-Headers': 'X-Proxy-Set-Cookie, Content-Type',
    Vary: 'Origin',
  };
}

function jsonResponse(payload, status, corsHeaders, extraHeaders = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...corsHeaders,
      ...extraHeaders,
    },
  });
}

function parseCookiePairs(cookieHeader) {
  const map = new Map();
  if (!cookieHeader) return map;
  for (const part of String(cookieHeader).split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const name = part.slice(0, eq).trim();
    const val = part.slice(eq + 1).trim();
    if (name) map.set(name, val);
  }
  return map;
}

function collectSetCookies(headers, cookieMap) {
  let rawList = [];
  if (typeof headers.getSetCookie === 'function') {
    rawList = headers.getSetCookie();
  } else {
    const single = headers.get('set-cookie');
    if (single) {
      // Split multiple Set-Cookie headers while preserving Expires dates (e.g. "Thu, 01 Jan...").
      rawList = single.split(/,(?=\s*[^;=,\s]+=[^;,]*)/);
    }
  }
  let updated = false;
  for (const entry of rawList) {
    const firstSegment = String(entry).split(';')[0] || '';
    const eq = firstSegment.indexOf('=');
    if (eq <= 0) continue;
    const name = firstSegment.slice(0, eq).trim();
    const val = firstSegment.slice(eq + 1).trim();
    if (!name) continue;
    if (val === '' || val === 'deleted') {
      cookieMap.delete(name);
    } else {
      cookieMap.set(name, val);
    }
    updated = true;
  }
  return updated;
}

function serializeCookieMap(cookieMap) {
  return Array.from(cookieMap.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

export default {
  async fetch(request, env = {}) {
    const cors = buildCorsHeaders(request, env);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: cors });
    }

    const reqUrl = new URL(request.url);
    const expectedKey = env?.PROXY_KEY ? String(env.PROXY_KEY).trim() : '';
    if (expectedKey) {
      const providedKey =
        request.headers.get('X-Proxy-Key') || reqUrl.searchParams.get('key') || '';
      if (providedKey !== expectedKey) {
        return jsonResponse({ ok: false, error: 'Unauthorized proxy key' }, 401, cors);
      }
    }

    if (reqUrl.pathname === '/health' && request.method === 'GET') {
      return jsonResponse({ ok: true, service: 'usc-campus-proxy' }, 200, cors);
    }

    const rawTarget = reqUrl.searchParams.get('target') || '';
    if (!rawTarget) {
      return jsonResponse({ ok: false, error: 'Missing ?target= parameter' }, 400, cors);
    }

    let targetUrl;
    try {
      targetUrl = new URL(rawTarget);
    } catch {
      return jsonResponse({ ok: false, error: 'Invalid target URL' }, 400, cors);
    }

    if (targetUrl.protocol !== 'http:' && targetUrl.protocol !== 'https:') {
      return jsonResponse({ ok: false, error: 'Unsupported protocol' }, 400, cors);
    }
    if (!isAllowedHost(targetUrl.hostname)) {
      return jsonResponse({ ok: false, error: 'Target host is not in allowlist' }, 403, cors);
    }

    const baseHeaders = new Headers();
    for (const h of FORWARDED_REQ_HEADERS) {
      const val = request.headers.get(h);
      if (val !== null) baseHeaders.set(h, val);
    }

    const cookieMap = parseCookiePairs(request.headers.get('X-Proxy-Cookie') || '');
    const bodyBuf =
      request.method !== 'GET' && request.method !== 'HEAD' ? await request.arrayBuffer() : null;

    let currentUrl = targetUrl;
    let currentMethod = request.method;
    let currentBody = bodyBuf;
    let upstreamRes = null;
    let hasNewCookies = false;

    for (let hop = 0; hop < 4; hop++) {
      const hopHeaders = new Headers(baseHeaders);
      const cookieStr = serializeCookieMap(cookieMap);
      if (cookieStr) hopHeaders.set('Cookie', cookieStr);

      upstreamRes = await fetch(currentUrl.toString(), {
        method: currentMethod,
        headers: hopHeaders,
        body: currentBody && currentMethod !== 'GET' && currentMethod !== 'HEAD' ? currentBody : undefined,
        redirect: 'manual',
      });

      if (collectSetCookies(upstreamRes.headers, cookieMap)) {
        hasNewCookies = true;
      }

      if (upstreamRes.status >= 300 && upstreamRes.status < 400) {
        const loc = upstreamRes.headers.get('location');
        if (!loc) break;
        const nextUrl = new URL(loc, currentUrl);
        if (
          (nextUrl.protocol !== 'http:' && nextUrl.protocol !== 'https:') ||
          !isAllowedHost(nextUrl.hostname)
        ) {
          return jsonResponse({ ok: false, error: 'Blocked redirect host' }, 403, cors);
        }
        if (upstreamRes.status !== 307 && upstreamRes.status !== 308) {
          currentMethod = 'GET';
          currentBody = null;
          hopHeaders.delete('content-type');
        }
        currentUrl = nextUrl;
        continue;
      }
      break;
    }

    const respHeaders = new Headers(cors);
    const contentType = upstreamRes.headers.get('content-type');
    if (contentType) respHeaders.set('Content-Type', contentType);
    respHeaders.set('Cache-Control', 'no-store');
    if (hasNewCookies && cookieMap.size > 0) {
      respHeaders.set('X-Proxy-Set-Cookie', serializeCookieMap(cookieMap));
    }

    return new Response(upstreamRes.body, {
      status: upstreamRes.status,
      statusText: upstreamRes.statusText,
      headers: respHeaders,
    });
  },
};
