import test from 'node:test';
import assert from 'node:assert/strict';
import { createCipheriv } from 'node:crypto';
import { calculateGPA, scoreToGradePoint } from '../src/lib/gpa';
import {
  calculateCurrentWeek,
  daysUntilExam,
  exportCoursesToICS,
  exportRemindersToICS,
  extractPickupCodes,
  formatCountdown,
  getLabChecklist,
  getNextUpcomingClass,
  getSmartHomeSchedule,
  isCourseInWeek,
  isLabCourse,
  parseCurlCommand,
  parseDeadlineMs,
} from '../src/lib/pharmacy';
import {
  exportBackupJson,
  exportEncryptedBackupJson,
  importBackupJson,
  importEncryptedBackupJson,
  isStorageLocked,
  loadAppState,
  saveAppState,
  saveEncryptedAppState,
  unlockAppState,
} from '../src/lib/storage';
import {
  decryptVaultPayload,
  encryptVaultPayload,
  isEncryptedVault,
  maskSecret,
  sanitizeStateForPlainBackup,
} from '../src/lib/vault';
import {
  buildProxiedUrl,
  encodeQiangzhiCredentials,
  encryptChaoxingField,
  getJwzxCaptchaUrl,
  getLife798CaptchaUrl,
  mergeCookieHeader,
  parseChaoxingCoursesJson,
  parseChaoxingExamsHtml,
  parseChaoxingWorksHtml,
  parseHyxsWashList,
  parseLibrarySeatList,
  parseQiangzhiEmptyRoomsHtml,
  parseQiangzhiExamsHtml,
  parseQiangzhiGradesHtml,
  parseQiangzhiScheduleHtml,
  parseQiangzhiWeeks,
} from '../src/lib/services';
import {
  DEFAULT_APP_STATE,
  DEMO_FIXTURE_STATE,
  HONGXIANG_BUILDINGS,
  QIUSHI6_LAUNDRY_ROOMS,
} from '../src/lib/defaults';
import { compareSemver } from '../src/lib/ota';
import proxyWorker from '../cloudflare-worker/worker.js';
import netlifyProxy from '../netlify/functions/proxy.mjs';

test('scoreToGradePoint matches USC 5.0 GPA formula', () => {
  assert.equal(scoreToGradePoint(59.9), 0);
  assert.equal(scoreToGradePoint(60), 1.0);
  assert.equal(scoreToGradePoint(88), 3.8);
  assert.equal(scoreToGradePoint(95), 4.5);
  assert.equal(scoreToGradePoint(105), 5.0);
});

test('calculateGPA reproduces official USC-Wiki example accurately', () => {
  const result = calculateGPA(DEMO_FIXTURE_STATE.grades);
  assert.equal(result.totalCredits, 20);
  assert.equal(result.weightedSum, 76.05);
  assert.equal(result.gpa, 3.8025);
});

test('calculateGPA handles failing and zero-credit edge cases', () => {
  const result = calculateGPA([
    { id: '1', name: '无机化学', credit: 4, score: 55, term: '1' },
    { id: '2', name: '大学英语', credit: 3, score: 80, term: '1' },
    { id: '3', name: '无效学分', credit: 0, score: 100, term: '1' },
  ]);
  // (4*0 + 3*3.0) / 7 = 9 / 7 = 1.2857
  assert.equal(result.totalCredits, 7);
  assert.equal(result.weightedSum, 9);
  assert.equal(result.gpa, 1.2857);
});

test('isLabCourse and getLabChecklist identify Pharmacy lab courses', () => {
  assert.equal(isLabCourse('无机化学实验'), true);
  assert.equal(isLabCourse('人体解剖生理学'), true);
  assert.equal(isLabCourse('制剂工程实训'), true);
  assert.equal(isLabCourse('高等数学A1'), false);

  const checklist = getLabChecklist('无机化学实验');
  assert.ok(checklist.includes('白大褂'));
  assert.ok(checklist.includes('实验预习报告'));
  assert.deepEqual(getLabChecklist('大学英语B1'), []);
});

test('extractPickupCodes parses Cainiao, JD, and SF campus SMS texts', () => {
  const sms = [
    '【菜鸟驿站】凭取件码 12-3-4567 到红湘菜鸟驿站领取包裹',
    '【京东快递】您的包裹已到红湘快递超市，取件码 A-12-345',
    '【顺丰速运】请凭取件码 884821 前往求是园顺丰点取件',
  ].join('\n');

  const parsed = extractPickupCodes(sms);
  assert.equal(parsed.length, 3);
  assert.deepEqual(
    parsed.map((p) => ({ carrier: p.carrier, code: p.code })),
    [
      { carrier: '菜鸟驿站', code: '12-3-4567' },
      { carrier: '京东', code: 'A-12-345' },
      { carrier: '顺丰', code: '884821' },
    ]
  );
});

test('exportCoursesToICS produces valid RFC 5545 VCALENDAR with lab alarm', () => {
  const ics = exportCoursesToICS(
    DEMO_FIXTURE_STATE.courses.slice(0, 4),
    DEMO_FIXTURE_STATE.semesterStartDate
  );
  assert.ok(ics.startsWith('BEGIN:VCALENDAR\r\n'));
  assert.ok(ics.includes('BEGIN:VEVENT\r\n'));
  assert.ok(ics.includes('RRULE:FREQ=WEEKLY;INTERVAL=1;'));
  assert.ok(ics.includes('白大褂'));
  assert.ok(ics.endsWith('END:VCALENDAR'));
});

test('calculateCurrentWeek clamps week between 1 and 20', () => {
  assert.equal(calculateCurrentWeek('2026-09-07', new Date(2026, 8, 1)), 1);
  assert.equal(calculateCurrentWeek('2026-09-07', new Date(2026, 8, 7)), 1);
  assert.equal(calculateCurrentWeek('2026-09-07', new Date(2026, 8, 14)), 2);
  assert.equal(calculateCurrentWeek('2026-09-07', new Date(2027, 5, 1)), 20);
});

test('daysUntilExam computes future, today, and past day offsets', () => {
  const base = new Date(2026, 11, 18); // 2026-12-18
  assert.equal(daysUntilExam('2026-12-18', base), 0);
  assert.equal(daysUntilExam('2026-12-25', base), 7);
  assert.equal(daysUntilExam('2026-12-15', base), -3);
});

test('parseCurlCommand extracts URL and Authorization/token headers', () => {
  const reqableCurl = [
    "curl 'https://api.hyxs.example.com/wash/machines?building=6' \\",
    "  -H 'Accept: application/json' \\",
    "  -H 'Authorization: Bearer hyxs_token_12345'",
  ].join('\n');

  assert.deepEqual(parseCurlCommand(reqableCurl), {
    url: 'https://api.hyxs.example.com/wash/machines?building=6',
    token: 'Bearer hyxs_token_12345',
  });

  const tokenCurl = 'curl "https://elec.usc.edu.cn/query" -H "token: abc999"';
  assert.deepEqual(parseCurlCommand(tokenCurl), {
    url: 'https://elec.usc.edu.cn/query',
    token: 'abc999',
  });

  assert.equal(parseCurlCommand('not a curl command'), null);
});

test('exportBackupJson and importBackupJson roundtrip and validate structure', () => {
  const raw = exportBackupJson(DEFAULT_APP_STATE);
  const restored = importBackupJson(raw);
  assert.equal(restored.endpoints.dormRoom, DEFAULT_APP_STATE.endpoints.dormRoom);
  assert.equal(restored.exams.length, DEFAULT_APP_STATE.exams.length);
  assert.equal(restored.campusRun.targetKm, DEFAULT_APP_STATE.campusRun.targetKm);

  const partial = importBackupJson(JSON.stringify({ courses: [] }));
  assert.deepEqual(partial.courses, []);
  assert.equal(partial.campusRun.completedKm, DEFAULT_APP_STATE.campusRun.completedKm);

  assert.throws(() => importBackupJson('{"foo":1}'), /备份文件格式无效/);
});

test('Life798 default gateway and Qiangzhi credential encoding are preconfigured', () => {
  assert.equal(DEFAULT_APP_STATE.endpoints.life798.gateway, 'https://i.ilife798.com/api/v1');
  const captcha = getLife798CaptchaUrl(DEFAULT_APP_STATE.endpoints.life798.gateway, 0.5);
  assert.ok(captcha.startsWith('https://i.ilife798.com/api/v1/captcha/?s=0.5&r='));
  assert.equal(encodeQiangzhiCredentials('20260101001', '123456'), 'MjAyNjAxMDEwMDE=%%%MTIzNDU2');
});

test('Huanyan Xinsheng gateway, Qiushi-6 room fids, and washList parser are configured', () => {
  assert.equal(DEFAULT_APP_STATE.endpoints.laundryUrl, 'https://app.fzairlines.com');
  assert.equal(QIUSHI6_LAUNDRY_ROOMS.length, 9);
  assert.equal(QIUSHI6_LAUNDRY_ROOMS[0].fid, 'WASHROOMY3EFC8FQQDQAPVLS57ALLFWK');

  const machines = parseHyxsWashList([
    { deviceId: 'd1', deviceNo: '6-01', name: '1号波轮洗衣机', status: 0, statusName: '空闲', tipMessage: '' },
    { deviceId: 'd2', deviceNo: '6-02', name: '2号滚筒洗衣机', status: 1, statusName: '使用中', tipMessage: '预计剩余 23 分钟' },
  ]);
  assert.equal(machines.length, 2);
  assert.equal(machines[0].free, true);
  assert.equal(machines[1].free, false);
  assert.equal(machines[1].remainMin, 23);
});

test('Qiangzhi captcha URL, schedule #kbtable parser, and grades #dataList parser work', () => {
  const captchaUrl = getJwzxCaptchaUrl('http://jwzx.usc.edu.cn:8924', 0.42);
  assert.equal(captchaUrl, 'http://jwzx.usc.edu.cn:8924/jsxsd/verifycode.servlet?t=0.42');

  const sampleKb = `
    <table id="kbtable">
      <tr><th>节次</th><th>一</th><th>二</th><th>三</th><th>四</th><th>五</th><th>六</th><th>日</th></tr>
      <tr>
        <th>第一大节</th>
        <td><div class="kbcontent">无机化学<br/><font title="老师">王明远</font><br/><font title="周次(节次)">1-16(周)[01-02节]</font><br/><font title="教室">红湘1教203</font></div></td>
        <td><div class="kbcontent">大学英语B1<br/><font title="老师">刘婷</font><br/><font title="周次(节次)">1-15(单周)</font><br/><font title="教室">外语楼206</font>---------------------<br/>药学导论<br/><font title="老师">张敏</font><br/><font title="周次(节次)">2-16(双周)</font><br/><font title="教室">药学楼101</font></div></td>
        <td>&nbsp;</td><td></td><td></td><td></td><td></td>
      </tr>
    </table>
  `;
  const courses = parseQiangzhiScheduleHtml(sampleKb);
  assert.equal(courses.length, 3);
  assert.equal(courses[0].name, '无机化学');
  assert.equal(courses[0].weekday, 1);
  assert.equal(courses[0].startSection, 1);
  assert.equal(courses[0].location, '红湘1教203');
  assert.equal(courses[1].weekType, 'odd');
  assert.equal(courses[2].name, '药学导论');
  assert.equal(courses[2].weekType, 'even');

  const sampleGrades = `
    <table id="dataList">
      <tr><th>序号</th><th>开课学期</th><th>课程编号</th><th>课程名称</th><th>成绩</th><th>学分</th></tr>
      <tr><td>1</td><td>2026-2027-1</td><td>PH101</td><td>无机化学</td><td><a href="#">91</a></td><td>4.5</td></tr>
      <tr><td>2</td><td>2026-2027-1</td><td>PE101</td><td>军事技能</td><td>优秀</td><td>2</td></tr>
    </table>
  `;
  const grades = parseQiangzhiGradesHtml(sampleGrades);
  assert.equal(grades.length, 2);
  assert.equal(grades[0].name, '无机化学');
  assert.equal(grades[0].score, 91);
  assert.equal(grades[0].credit, 4.5);
  assert.equal(grades[1].score, 95);
});

test('Qiangzhi empty classroom parser and library seat list parser handle real shapes', () => {
  assert.ok(HONGXIANG_BUILDINGS.includes('红湘第1教学楼'));
  const roomHtml = `
    <table id="dataList">
      <tr><th>序号</th><th>教室名称</th><th>教学楼</th><th>座位数</th><th>占用情况</th></tr>
      <tr><td>1</td><td>红湘1教-205</td><td>红湘第1教学楼</td><td>120</td><td>空</td></tr>
      <tr><td>2</td><td>红湘1教-206</td><td>红湘第1教学楼</td><td>120</td><td>已占(高等数学)</td></tr>
      <tr><td>3</td><td>外语楼-301</td><td>外语楼</td><td>60</td><td></td></tr>
    </table>
  `;
  const rooms = parseQiangzhiEmptyRoomsHtml(roomHtml);
  assert.equal(rooms.length, 2);
  assert.equal(rooms[0].roomName, '红湘1教-205');
  assert.equal(rooms[0].seats, 120);
  assert.equal(rooms[1].roomName, '外语楼-301');

  const libPayload = {
    data: {
      list: [
        { id: 'a1', areaName: '红湘馆三楼自习区', freeSeats: 42, totalSeats: 180 },
        { id: 'a2', roomName: '红湘馆四楼考研区', available: 0, capacity: 120 },
      ],
    },
  };
  const areas = parseLibrarySeatList(libPayload);
  assert.equal(areas.length, 2);
  assert.equal(areas[0].areaName, '红湘馆三楼自习区');
  assert.equal(areas[0].freeSeats, 42);
  assert.equal(areas[1].totalSeats, 120);
});

test('parseCurlCommand extracts X2-AccessToken and Cookie headers and backup merges timer defaults', () => {
  const x2Curl = "curl 'https://app.fzairlines.com/washroom/query-detail' -H 'X2-AccessToken: tk_xyz'";
  assert.deepEqual(parseCurlCommand(x2Curl), {
    url: 'https://app.fzairlines.com/washroom/query-detail',
    token: 'tk_xyz',
  });

  const cookieCurl = "curl 'http://elec.usc.edu.cn/api' -b 'JSESSIONID=998877'";
  assert.deepEqual(parseCurlCommand(cookieCurl), {
    url: 'http://elec.usc.edu.cn/api',
    token: 'JSESSIONID=998877',
  });

  const cookieHeaderCurl = "curl 'http://lib.usc.edu.cn/seat' -H 'Cookie: sid=abc'";
  assert.deepEqual(parseCurlCommand(cookieHeaderCurl), {
    url: 'http://lib.usc.edu.cn/seat',
    token: 'sid=abc',
  });

  const restored = importBackupJson(JSON.stringify({ courses: [] }));
  assert.equal(restored.activeLaundry, null);
  assert.equal(restored.activeWater, null);
});

test('compareSemver orders OTA version numbers accurately', () => {
  assert.equal(compareSemver('1.0.12', '1.0.2'), 1);
  assert.equal(compareSemver('1.0.2', '1.0.2'), 0);
  assert.equal(compareSemver('1.0.0', '1.1.0'), -1);
  assert.equal(compareSemver('v2.0.0', '1.9.99'), 1);
});

test('vault encrypts and decrypts payloads cleanly and blocks tampering', async () => {
  const secretJson = JSON.stringify({ token: 'token_abc_999', uid: 'u100' });
  const env = await encryptVaultPayload(secretJson, 'Pharmacy#2026');
  assert.equal(isEncryptedVault(env), true);
  assert.equal(env.v, 1);
  assert.equal(env.alg, 'PBKDF2-SHA256+AES-256-GCM');
  assert.equal(env.iter, 210_000);
  assert.ok(!JSON.stringify(env).includes('token_abc_999'));

  const decrypted = await decryptVaultPayload(env, 'Pharmacy#2026');
  assert.equal(decrypted, secretJson);

  await assert.rejects(() => decryptVaultPayload(env, 'WrongPass'), /口令错误/);

  const tampered = { ...env, ct: `${env.ct[0] === 'A' ? 'B' : 'A'}${env.ct.slice(1)}` };
  await assert.rejects(() => decryptVaultPayload(tampered, 'Pharmacy#2026'), /口令错误/);

  const downgraded = { ...env, iter: 1 };
  assert.equal(isEncryptedVault(downgraded), false);
  await assert.rejects(() => decryptVaultPayload(downgraded as never, 'Pharmacy#2026'), /格式无效/);
});

test('sanitizeStateForPlainBackup, maskSecret, and encrypted backup protect PII', async () => {
  const populated = {
    ...DEFAULT_APP_STATE,
    endpoints: {
      ...DEFAULT_APP_STATE.endpoints,
      laundryToken: 'hyxs_tok_123456',
      librarySeatToken: 'lib_tok_987654',
      life798: {
        ...DEFAULT_APP_STATE.endpoints.life798,
        token: 'life_jwt_secret',
        uid: '8848',
        phone: '13812345678',
      },
    },
  };

  const sanitized = sanitizeStateForPlainBackup(populated);
  assert.equal(sanitized.endpoints.laundryToken, '');
  assert.equal(sanitized.endpoints.librarySeatToken, '');
  assert.equal(sanitized.endpoints.life798.token, '');
  assert.equal(sanitized.endpoints.life798.uid, '');
  assert.equal(sanitized.endpoints.life798.phone, '');
  assert.equal(sanitized.endpoints.dormRoom, DEFAULT_APP_STATE.endpoints.dormRoom);

  const plainJson = exportBackupJson(populated);
  assert.ok(!plainJson.includes('hyxs_tok_123456'));
  assert.ok(!plainJson.includes('life_jwt_secret'));
  assert.ok(!plainJson.includes('13812345678'));

  const encryptedBackup = await exportEncryptedBackupJson(populated, 'Backup#Pass99');
  assert.equal(isEncryptedVault(encryptedBackup), true);
  assert.ok(!encryptedBackup.includes('life_jwt_secret'));

  await assert.rejects(() => importEncryptedBackupJson(encryptedBackup), /输入口令/);
  await assert.rejects(() => importEncryptedBackupJson(encryptedBackup, 'Wrong'), /口令错误/);

  const restoredFull = await importEncryptedBackupJson(encryptedBackup, 'Backup#Pass99');
  assert.equal(restoredFull.endpoints.life798.token, 'life_jwt_secret');
  assert.equal(restoredFull.endpoints.life798.phone, '13812345678');
  assert.equal(restoredFull.endpoints.laundryToken, 'hyxs_tok_123456');

  assert.equal(maskSecret('13812345678'), '138****678');
  assert.equal(maskSecret('1234'), '****');
  assert.equal(maskSecret(''), '');
});

test('encrypted local storage lock and unlock guard raw reads', async () => {
  const prevStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const map = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
      setItem: (k: string, v: string) => {
        map.set(k, v);
      },
      removeItem: (k: string) => {
        map.delete(k);
      },
    },
  });

  try {
    const populated = {
      ...DEFAULT_APP_STATE,
      endpoints: {
        ...DEFAULT_APP_STATE.endpoints,
        laundryToken: 'secret_hyxs',
        life798: {
          ...DEFAULT_APP_STATE.endpoints.life798,
          token: 'secret_life798',
          phone: '13900001111',
        },
      },
    };

    await saveEncryptedAppState(populated, 'LockPass!88');
    assert.equal(isStorageLocked(), true);

    const safeDefault = loadAppState();
    assert.equal(safeDefault.endpoints.laundryToken, '');
    assert.equal(safeDefault.endpoints.life798.phone, '');

    await assert.rejects(() => unlockAppState('BadPass'), /口令错误/);
    const unlocked = await unlockAppState('LockPass!88');
    assert.equal(unlocked.endpoints.laundryToken, 'secret_hyxs');
    assert.equal(unlocked.endpoints.life798.token, 'secret_life798');

    await saveAppState(unlocked);
    assert.equal(isStorageLocked(), false);
  } finally {
    if (prevStorage) {
      Object.defineProperty(globalThis, 'localStorage', prevStorage);
    } else {
      delete (globalThis as Record<string, unknown>).localStorage;
    }
  }
});

test('buildProxiedUrl, mergeCookieHeader, room 605 defaults, and proxyKey sanitization work', () => {
  assert.equal(DEFAULT_APP_STATE.endpoints.dormRoom, '红湘校区·求是园6栋 605');
  assert.equal(DEFAULT_APP_STATE.endpoints.laundryRoomFid, 'WASHROOMY3EFC8FQQDQAPVLS57ALLFBG');
  assert.equal(DEFAULT_APP_STATE.courses.length, 0);
  assert.equal(DEFAULT_APP_STATE.grades.length, 0);
  assert.equal(DEFAULT_APP_STATE.exams.length, 0);
  assert.equal(DEFAULT_APP_STATE.pickups.length, 0);
  assert.equal(DEFAULT_APP_STATE.deadlines.length, 0);
  assert.equal(DEFAULT_APP_STATE.electricityKwh, 0);
  assert.equal(DEFAULT_APP_STATE.life798Balance, 0);

  const rawTarget = 'http://jwzx.usc.edu.cn:8924/jsxsd/verifycode.servlet';
  assert.equal(buildProxiedUrl(rawTarget, ''), rawTarget);
  assert.equal(
    buildProxiedUrl(rawTarget, 'https://usc-campus-proxy.demo.workers.dev/'),
    `https://usc-campus-proxy.demo.workers.dev/?target=${encodeURIComponent(rawTarget)}`
  );
  assert.equal(
    buildProxiedUrl(rawTarget, 'https://usc-campus-proxy.demo.workers.dev', 'k+1'),
    `https://usc-campus-proxy.demo.workers.dev/?target=${encodeURIComponent(rawTarget)}&key=k%2B1`
  );

  assert.equal(
    mergeCookieHeader('SERVERID=s1; JSESSIONID=old', 'JSESSIONID=new123; Path=/jsxsd; HttpOnly'),
    'SERVERID=s1; JSESSIONID=new123'
  );
  assert.equal(
    mergeCookieHeader('', 'JSESSIONID=abc; route=r2'),
    'JSESSIONID=abc; route=r2'
  );

  const populated = {
    ...DEFAULT_APP_STATE,
    endpoints: {
      ...DEFAULT_APP_STATE.endpoints,
      proxyUrl: 'https://usc-campus-proxy.demo.workers.dev',
      proxyKey: 'super_secret_proxy_key',
    },
  };
  const sanitized = sanitizeStateForPlainBackup(populated);
  assert.equal(sanitized.endpoints.proxyUrl, 'https://usc-campus-proxy.demo.workers.dev');
  assert.equal(sanitized.endpoints.proxyKey, '');
});

test('Cloudflare Worker proxy enforces CORS, host allowlist, health check, and PROXY_KEY', async () => {
  const preflight = await proxyWorker.fetch(
    new Request('https://proxy.example.com/?target=https://i.ilife798.com/api/v1/acc/login', {
      method: 'OPTIONS',
      headers: { Origin: 'https://lmq-star.github.io' },
    }),
    {}
  );
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('Access-Control-Allow-Origin'), 'https://lmq-star.github.io');
  assert.ok(preflight.headers.get('Access-Control-Expose-Headers')?.includes('X-Proxy-Set-Cookie'));

  const healthOk = await proxyWorker.fetch(new Request('https://proxy.example.com/health'), {});
  assert.equal(healthOk.status, 200);
  const healthBody = (await healthOk.json()) as { ok: boolean; service: string };
  assert.equal(healthBody.ok, true);
  assert.equal(healthBody.service, 'usc-campus-proxy');

  const blocked = await proxyWorker.fetch(
    new Request('https://proxy.example.com/?target=https://evil.example.com/steal'),
    {}
  );
  assert.equal(blocked.status, 403);

  const unauth = await proxyWorker.fetch(new Request('https://proxy.example.com/health'), {
    PROXY_KEY: 'my_key_99',
  });
  assert.equal(unauth.status, 401);

  const authed = await proxyWorker.fetch(
    new Request('https://proxy.example.com/health', {
      headers: { 'X-Proxy-Key': 'my_key_99' },
    }),
    { PROXY_KEY: 'my_key_99' }
  );
  assert.equal(authed.status, 200);
});

test('getSmartHomeSchedule advances from today to tomorrow after classes finish', () => {
  const courses = DEMO_FIXTURE_STATE.courses;
  // Monday morning (Week 15, Monday 09:00): Monday has sections 1-4 ending at 11:40 -> show Monday
  const mondayMorning = new Date(2026, 11, 14, 9, 0);
  const monRes = getSmartHomeSchedule(courses, 15, mondayMorning);
  assert.equal(monRes.isTomorrow, false);
  assert.equal(monRes.weekday, 1);
  assert.equal(monRes.courses.length, 2);

  // Monday afternoon (Week 15, Monday 12:00): after 11:40 -> show Tuesday schedule
  const mondayNoon = new Date(2026, 11, 14, 12, 0);
  const tueRes = getSmartHomeSchedule(courses, 15, mondayNoon);
  assert.equal(tueRes.isTomorrow, true);
  assert.equal(tueRes.weekday, 2);
  assert.equal(tueRes.week, 15);
  assert.equal(tueRes.courses.length, 2);

  // Sunday late night (Week 15, Sunday 22:00): no Sunday class, after 21:00 -> Monday of Week 16
  const sundayNight = new Date(2026, 11, 20, 22, 0);
  const nextWeekRes = getSmartHomeSchedule(courses, 15, sundayNight);
  assert.equal(nextWeekRes.isTomorrow, true);
  assert.equal(nextWeekRes.weekday, 1);
  assert.equal(nextWeekRes.week, 16);
  assert.equal(nextWeekRes.courses.length, 2);
});

test('legacy cached demo data migrates cleanly and fills active proxyUrl', () => {
  const legacyCached = {
    ...DEMO_FIXTURE_STATE,
    endpoints: {
      ...DEMO_FIXTURE_STATE.endpoints,
      proxyUrl: '',
      life798: { ...DEMO_FIXTURE_STATE.endpoints.life798, token: '' },
      laundryToken: '',
    },
  };
  const migrated = importBackupJson(JSON.stringify(legacyCached));
  assert.equal(migrated.courses.length, 0);
  assert.equal(migrated.electricityKwh, 0);
  assert.equal(migrated.endpoints.proxyUrl, DEFAULT_APP_STATE.endpoints.proxyUrl);
});

test('Netlify Function proxy handles health check, CORS, and host allowlist', async () => {
  const health = await netlifyProxy(new Request('https://demo.netlify.app/api/proxy/health'));
  assert.equal(health.status, 200);
  const body = (await health.json()) as { ok: boolean; service: string };
  assert.equal(body.ok, true);
  assert.equal(body.service, 'usc-campus-proxy-netlify');

  const blocked = await netlifyProxy(
    new Request('https://demo.netlify.app/api/proxy?target=https://evil.example.com/')
  );
  assert.equal(blocked.status, 403);
});

test('encryptChaoxingField matches AES-128-CBC PKCS7 cipher spec', async () => {
  const plain = '13800138000';
  const cipher = createCipheriv('aes-128-cbc', 'u2oh6Vu^HWe4_AES', 'u2oh6Vu^HWe4_AES');
  const expected = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]).toString('base64');
  assert.equal(await encryptChaoxingField(plain), expected);
});

test('Chaoxing course, work, and exam parsers extract pending deadlines accurately', () => {
  const nowMs = new Date(2026, 11, 18, 10, 0, 0).getTime();
  const courses = parseChaoxingCoursesJson({
    channelList: [
      { content: { id: 101, cpi: 555, state: 0, course: { data: [{ id: 202, name: '有机化学' }] } } },
      { content: { id: 102, cpi: 556, state: 1, course: { data: [{ id: 203, name: '已结课实验' }] } } },
    ],
  });
  assert.equal(courses.length, 1);
  assert.deepEqual(courses[0], { courseId: '202', classId: '101', cpi: '555', name: '有机化学' });

  const workHtml = `
    <ul class="bottomList">
      <li>
        <div class="right-content">
          <p class="overHidden2 fl">第3章立体化学作业</p>
          <p class="status fl">未交</p>
          <div class="time notOver">剩余 18小时30分钟</div>
        </div>
      </li>
      <li>
        <div class="right-content">
          <p class="overHidden2 fl">第1章绪论作业</p>
          <p class="status fl">已完成</p>
          <div class="time notOver">剩余 2天</div>
        </div>
      </li>
    </ul>`;
  const works = parseChaoxingWorksHtml(workHtml, '有机化学', nowMs);
  assert.equal(works.length, 1);
  assert.equal(works[0].title, '有机化学 · 第3章立体化学作业');
  assert.equal(works[0].source, '学习通');
  assert.equal(works[0].kind, 'homework');
  assert.equal(formatCountdown(works[0].dueAtMs!, nowMs).urgent, true);

  const examHtml = `
    <ul class="bottomList">
      <li>
        <p class="overHidden2">阶段测验二</p>
        <span class="status">待做</span>
        <div class="time">2026-12-28 09:00 ~ 2026-12-28 11:00</div>
      </li>
      <li>
        <p class="overHidden2">阶段测验一</p>
        <span class="status">已完成</span>
        <div class="time">2026-12-10 09:00</div>
      </li>
    </ul>`;
  const cxExams = parseChaoxingExamsHtml(examHtml, '药用植物学', nowMs);
  assert.equal(cxExams.deadlines.length, 1);
  assert.equal(cxExams.deadlines[0].kind, 'exam');
  assert.equal(cxExams.exams.length, 1);
  assert.equal(cxExams.exams[0].date, '2026-12-28');
  assert.equal(cxExams.exams[0].time, '09:00');
  assert.equal(cxExams.exams[0].location, '学习通线上考试');
});

test('parseQiangzhiExamsHtml parses exam date, time, room, and seat', () => {
  const html = `
    <table id="dataList">
      <tr>
        <th>序号</th><th>校区</th><th>考试场次</th><th>课程编号</th>
        <th>课程名称</th><th>考试时间</th><th>考场</th><th>座位号</th>
      </tr>
      <tr>
        <td>1</td><td>红湘校区</td><td>2026-2027-1</td><td>CHEM101</td>
        <td>无机化学</td><td>2027-1-12 9:00-11:00</td><td>红湘1教201</td><td>18</td>
      </tr>
    </table>`;
  const exams = parseQiangzhiExamsHtml(html);
  assert.equal(exams.length, 1);
  assert.equal(exams[0].courseName, '无机化学');
  assert.equal(exams[0].date, '2027-01-12');
  assert.equal(exams[0].time, '09:00');
  assert.equal(exams[0].location, '红湘1教201');
  assert.equal(exams[0].seat, '18');
});

test('countdown helpers, next class lookup, and 24h+2h ICS reminder export work cleanly', () => {
  const now = new Date(2026, 11, 14, 9, 10, 0); // Monday Week 15, 09:10
  const nextClass = getNextUpcomingClass(DEMO_FIXTURE_STATE.courses, 15, now);
  assert.ok(nextClass);
  assert.equal(nextClass.course.name, '高等数学A1');
  assert.equal(nextClass.startClock, '10:00');
  assert.equal(nextClass.minutesUntil, 50);

  const dueSoon = parseDeadlineMs('剩余 5小时30分钟', now.getTime())!;
  const cdSoon = formatCountdown(dueSoon, now.getTime());
  assert.equal(cdSoon.urgent, true);
  assert.equal(cdSoon.label, '剩 5小时30分');

  const dueLater = parseDeadlineMs('2026-12-20 23:59', now.getTime())!;
  assert.equal(formatCountdown(dueLater, now.getTime()).urgent, false);

  const ics = exportRemindersToICS(
    [
      {
        id: 't1',
        title: '有机化学实验报告',
        source: '学习通',
        dueAt: '2026-12-20 23:59',
        dueAtMs: dueLater,
        kind: 'homework',
        done: false,
      },
      {
        id: 't2',
        title: '已完成任务不应导出',
        source: '学习通',
        dueAt: '2026-12-20 23:59',
        dueAtMs: dueLater,
        done: true,
      },
    ],
    [
      {
        id: 'ex1',
        courseName: '高等数学A1',
        date: '2027-01-12',
        time: '09:00',
        location: '红湘1教105',
        seat: '22',
      },
    ]
  );
  assert.ok(ics.includes('X-WR-CALNAME:南华作业与考试提醒'));
  assert.ok(ics.includes('SUMMARY:作业DDL · 有机化学实验报告'));
  assert.ok(ics.includes('SUMMARY:考试 · 高等数学A1'));
  assert.ok(!ics.includes('已完成任务不应导出'));
  assert.ok(ics.includes('TRIGGER:-PT24H'));
  assert.ok(ics.includes('TRIGGER:-PT2H'));
});

test('Netlify and Cloudflare proxies allow *.chaoxing.com and forward X-Proxy-Set-Cookie', async (t) => {
  const mockFetch = t.mock.method(globalThis, 'fetch', async (url: unknown) => {
    const str = String(url);
    assert.ok(str.includes('chaoxing.com'), `Unexpected fetch URL: ${str}`);
    return new Response(JSON.stringify({ status: true }), {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
        'Set-Cookie': 'UID=12345; Path=/; Domain=.chaoxing.com',
      },
    });
  });

  const netRes = await netlifyProxy(
    new Request('https://demo.netlify.app/api/proxy?target=https%3A%2F%2Fpassport2.chaoxing.com%2Ffanyalogin', {
      method: 'POST',
    })
  );
  assert.equal(netRes.status, 200);
  assert.ok(netRes.headers.get('X-Proxy-Set-Cookie')?.includes('UID=12345'));

  const cfRes = await proxyWorker.fetch(
    new Request('https://proxy.example.com/?target=https%3A%2F%2Fmooc2-ans.chaoxing.com%2Fmooc2-ans%2Fwork%2Fstu-work'),
    {}
  );
  assert.equal(cfRes.status, 200);
  assert.equal(mockFetch.mock.callCount(), 2);
});

test('Qiangzhi parser handles Sunday-first header, kbcontent1 vs kbcontent, comma weeks, and 4-section labs', () => {
  const realQiangzhiHtml = `
    <table id="kbtable">
      <tr>
        <th>&nbsp;</th><th>星期日</th><th>星期一</th><th>星期二</th><th>星期三</th><th>星期四</th><th>星期五</th><th>星期六</th>
      </tr>
      <tr>
        <th>第一大节<br/>08:00-09:40</th>
        <td>&nbsp;</td>
        <td>
          <div class="kbcontent1">无机化学<br/></div>
          <div class="kbcontent" style="display:none;">
            无机化学<br/><font title="老师">王明远</font><br/><font title="周次(节次)">1-16(周)[01-02节]</font><br/><font title="教室">红湘1教203</font>
          </div>
        </td>
        <td>&nbsp;</td><td>&nbsp;</td><td>&nbsp;</td><td>&nbsp;</td>
        <td>
          <div class="kbcontent1">形势与政策<br/></div>
          <div class="kbcontent" style="display:none;">
            形势与政策<br/><font title="老师">张老师</font><br/><font title="周次(节次)">4,6(周)[01-02节]</font><br/><font title="教室">红湘2教101</font>
          </div>
        </td>
      </tr>
      <tr>
        <th>第三大节<br/>14:00-17:40</th>
        <td>&nbsp;</td><td>&nbsp;</td>
        <td>
          <div class="kbcontent1">有机化学实验<br/></div>
          <div class="kbcontent" style="display:none;">
            有机化学实验<br/><font title="老师">李老师</font><br/><font title="周次(节次)">2-16(双周)[05-06-07-08节]</font><br/><font title="教室">药学实验中心302</font>
          </div>
        </td>
        <td>&nbsp;</td><td>&nbsp;</td><td>&nbsp;</td><td>&nbsp;</td>
      </tr>
      <tr><th>备注</th><td colspan="7">全校公共选修</td></tr>
    </table>`;

  const parsed = parseQiangzhiScheduleHtml(realQiangzhiHtml);
  assert.equal(parsed.length, 3);

  const chem = parsed.find((c) => c.name === '无机化学')!;
  assert.equal(chem.weekday, 1); // Monday, NOT shifted to Tuesday!
  assert.equal(chem.startSection, 1);
  assert.equal(chem.span, 2);

  const politics = parsed.find((c) => c.name === '形势与政策')!;
  assert.equal(politics.weekday, 6); // Saturday, NOT shifted to Sunday!
  assert.deepEqual(politics.weeks, [4, 6]);
  assert.equal(isCourseInWeek(politics, 4), true);
  assert.equal(isCourseInWeek(politics, 5), false);
  assert.equal(isCourseInWeek(politics, 15), false); // Past Saturday course hidden in Week 15!

  const lab = parsed.find((c) => c.name === '有机化学实验')!;
  assert.equal(lab.weekday, 2);
  assert.equal(lab.weekType, 'even');
  assert.equal(lab.startSection, 5);
  assert.equal(lab.span, 4);

  const weekMeta = parseQiangzhiWeeks('1-3,6,8-9(周)[03-04节]');
  assert.deepEqual(weekMeta.weeks, [1, 2, 3, 6, 8, 9]);

  // Verify non-contiguous ICS emits exact individual events without spurious continuous weeks
  const ics = exportCoursesToICS([politics], '2026-09-07');
  assert.ok(ics.includes(`UID:usc-${politics.id}-w4@qiushi6.cn`));
  assert.ok(ics.includes(`UID:usc-${politics.id}-w6@qiushi6.cn`));
  assert.ok(!ics.includes('-w5@'));
});

test('getLife798CaptchaUrl stays deterministic across re-renders for the same seed', () => {
  const url1 = getLife798CaptchaUrl('https://i.ilife798.com/api/v1', 0.12345);
  const url2 = getLife798CaptchaUrl('https://i.ilife798.com/api/v1', 0.12345);
  assert.equal(url1, url2);
  assert.equal(url1, 'https://i.ilife798.com/api/v1/captcha/?s=0.12345&r=0.12345');
});
