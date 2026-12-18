import { useState } from 'react';
import {
  Armchair,
  Bus,
  Compass,
  Download,
  ExternalLink,
  Phone,
  Search,
  Settings,
  Timer,
  Upload,
  Wifi,
} from 'lucide-react';
import type { AppState, EmptyClassroom, LibraryAreaSeat } from '../types';
import {
  CAMPUS_PORTALS,
  DEFAULT_APP_STATE,
  EMERGENCY_CONTACTS,
  HONGXIANG_BUILDINGS,
  SHUTTLE_SCHEDULE,
} from '../lib/defaults';
import {
  loginCampusWifi,
  queryEmptyClassrooms,
  queryLibrarySeats,
  testProxyHealth,
} from '../lib/services';
import {
  exportBackupJson,
  exportEncryptedBackupJson,
  importEncryptedBackupJson,
} from '../lib/storage';
import { maskSecret } from '../lib/vault';
import { parseCurlCommand } from '../lib/pharmacy';
import { scheduleLocalReminder } from '../lib/notify';
import { checkAndApplyOtaUpdate, getCurrentOtaVersion } from '../lib/ota';

interface CampusTabProps {
  state: AppState;
  onUpdateState: (updater: (prev: AppState) => AppState) => void;
  onToast: (msg: string) => void;
  focusConfig?: boolean;
  vaultEnabled: boolean;
  onEnableVault: (passphrase: string) => Promise<void>;
  onDisableVault: () => Promise<void>;
  onLockNow: () => void;
}

function getNextDeparture(times: string[]): string {
  const now = new Date();
  const curMin = now.getHours() * 60 + now.getMinutes();
  for (const t of times) {
    const [hh, mm] = t.split(':').map(Number);
    const diff = hh * 60 + mm - curMin;
    if (diff >= 0) {
      const h = Math.floor(diff / 60);
      const m = diff % 60;
      return `下一班 ${t}（${h > 0 ? `${h}小时` : ''}${m}分钟后）`;
    }
  }
  return `今日末班已发，明日首班 ${times[0]}`;
}

export function CampusTab({
  state,
  onUpdateState,
  onToast,
  focusConfig,
  vaultEnabled,
  onEnableVault,
  onDisableVault,
  onLockNow,
}: CampusTabProps) {
  const [wifiUser, setWifiUser] = useState('');
  const [wifiPass, setWifiPass] = useState('');
  const [backupText, setBackupText] = useState('');
  const [curlDraft, setCurlDraft] = useState('');
  const [showConfig, setShowConfig] = useState(Boolean(focusConfig));
  const [spaceMode, setSpaceMode] = useState<'room' | 'library'>('room');
  const [roomWeekday, setRoomWeekday] = useState(() => {
    const d = new Date().getDay();
    return d === 0 ? 7 : d;
  });
  const [roomSectionStart, setRoomSectionStart] = useState(1);
  const [roomBuilding, setRoomBuilding] = useState(HONGXIANG_BUILDINGS[0]);
  const [emptyRooms, setEmptyRooms] = useState<EmptyClassroom[]>([]);
  const [librarySeats, setLibrarySeats] = useState<LibraryAreaSeat[]>([]);
  const [spaceBusy, setSpaceBusy] = useState(false);
  const [otaBusy, setOtaBusy] = useState(false);
  const [vaultPassInput, setVaultPassInput] = useState('');
  const [vaultBusy, setVaultBusy] = useState(false);
  const [backupPass, setBackupPass] = useState('');
  const [proxyBusy, setProxyBusy] = useState(false);

  async function handleTestProxy() {
    setProxyBusy(true);
    const res = await testProxyHealth(state.endpoints.proxyUrl, state.endpoints.proxyKey);
    setProxyBusy(false);
    onToast(res.message);
  }

  function handleCopyWebShareLink() {
    const cleanProxy = state.endpoints.proxyUrl.trim().replace(/\/$/, '');
    if (!cleanProxy) {
      onToast('请先填写网页端转发代理 URL');
      return;
    }
    const params = new URLSearchParams({ proxy: cleanProxy });
    if (state.endpoints.proxyKey.trim()) {
      params.set('pkey', state.endpoints.proxyKey.trim());
    }
    const link = `https://lmq-star.github.io/usc-campus-app/#${params.toString()}`;
    if (navigator.clipboard) {
      navigator.clipboard.writeText(link).catch(() => {});
    }
    onToast('已复制网页端专属链接，微信发她点开即可自动配置代理');
  }

  async function handleWifiLogin() {
    const res = await loginCampusWifi(state.endpoints, wifiUser, wifiPass);
    if (res.ok) {
      setWifiPass('');
    }
    onToast(res.message);
  }

  async function handleExportJson() {
    const pass = backupPass.trim();
    try {
      const json = pass
        ? await exportEncryptedBackupJson(state, pass)
        : exportBackupJson(state);
      setBackupText(json);
      if (navigator.clipboard) {
        navigator.clipboard.writeText(json).catch(() => {});
      }
      onToast(
        pass
          ? '已生成 AES-256 加密备份并复制到下方文本框（含全部凭据）'
          : '已生成脱敏备份 JSON（已自动剔除账号 Token 与手机号）'
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : '导出备份失败');
    }
  }

  async function handleImportJson() {
    try {
      const next = await importEncryptedBackupJson(backupText, backupPass.trim() || undefined);
      onUpdateState(() => next);
      setBackupPass('');
      onToast('已成功恢复备份数据');
    } catch (err) {
      onToast(err instanceof Error ? err.message : '导入失败');
    }
  }

  async function handleToggleVaultEnable() {
    setVaultBusy(true);
    try {
      await onEnableVault(vaultPassInput);
      setVaultPassInput('');
    } catch (err) {
      onToast(err instanceof Error ? err.message : '开启加密保险箱失败');
    } finally {
      setVaultBusy(false);
    }
  }

  async function handleToggleVaultDisable() {
    setVaultBusy(true);
    try {
      await onDisableVault();
    } finally {
      setVaultBusy(false);
    }
  }

  function handleApplyCurl(target: 'laundry' | 'electricity' | 'library') {
    const parsed = parseCurlCommand(curlDraft);
    if (!parsed) {
      onToast('未识别到有效的 cURL URL，请使用 Reqable 右键“复制为 cURL”');
      return;
    }
    onUpdateState((prev) => ({
      ...prev,
      endpoints:
        target === 'laundry'
          ? {
              ...prev.endpoints,
              laundryUrl: parsed.url,
              laundryToken: parsed.token || prev.endpoints.laundryToken,
            }
          : target === 'library'
            ? {
                ...prev.endpoints,
                librarySeatUrl: parsed.url,
                librarySeatToken: parsed.token || prev.endpoints.librarySeatToken,
              }
            : {
                ...prev.endpoints,
                electricityUrl: parsed.url,
              },
    }));
    setCurlDraft('');
    onToast(
      target === 'laundry'
        ? `已解析填入桓延新盛接口${parsed.token ? '（含 Token）' : ''}`
        : target === 'library'
          ? `已解析填入图书馆选座接口${parsed.token ? '（含 Token）' : ''}`
          : '已解析填入电费接口 URL'
    );
  }

  async function handleQueryEmptyRooms() {
    setSpaceBusy(true);
    const res = await queryEmptyClassrooms(state.endpoints, {
      week: state.currentWeek,
      weekday: roomWeekday,
      startSection: roomSectionStart,
      endSection: Math.min(10, roomSectionStart + 1),
      building: roomBuilding,
    });
    setSpaceBusy(false);
    if (res.ok && res.data) {
      setEmptyRooms(res.data);
    }
    onToast(res.message);
  }

  async function handleQueryLibrarySeats() {
    setSpaceBusy(true);
    const res = await queryLibrarySeats(state.endpoints);
    setSpaceBusy(false);
    if (res.ok && res.data) {
      setLibrarySeats(res.data);
    }
    onToast(res.message);
  }

  async function handleSeatReminder(label: string, minutes: number) {
    const remindSec = Math.max(10, (minutes - 3) * 60);
    const res = await scheduleLocalReminder(
      3001,
      `图书馆座位防违约提醒：${label}`,
      `距离 ${minutes} 分钟超时还剩 3 分钟，记得回馆/扫码保座！`,
      remindSec
    );
    onToast(`已设 ${label}（${minutes}分钟）倒计时（${res.message}）`);
  }

  async function handleCheckOta() {
    setOtaBusy(true);
    const res = await checkAndApplyOtaUpdate(false);
    setOtaBusy(false);
    if (res.message) onToast(res.message);
  }

  return (
    <div className="page">
      <div className="hero-header">
        <div>
          <h1 className="hero-title">校园生活 & 设置</h1>
          <p className="hero-sub">红湘校区 · 找空教室/图书馆 · 校车 · 抓包配置</p>
        </div>
        <span className="badge">USC</span>
      </div>

      <div className="card">
        <div className="card-header">
          <h2 className="card-title">
            <Armchair size={17} color="#0d9488" />
            自习找位置 · 空教室 / 图书馆选座
          </h2>
          <div className="chip-row">
            <button
              type="button"
              className={`chip ${spaceMode === 'room' ? 'active' : ''}`}
              onClick={() => setSpaceMode('room')}
            >
              空教室
            </button>
            <button
              type="button"
              className={`chip ${spaceMode === 'library' ? 'active' : ''}`}
              onClick={() => setSpaceMode('library')}
            >
              图书馆选座
            </button>
          </div>
        </div>

        {spaceMode === 'room' ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div className="grid-2">
              <select
                className="select"
                value={roomWeekday}
                onChange={(e) => setRoomWeekday(Number(e.target.value))}
              >
                {['周一', '周二', '周三', '周四', '周五', '周六', '周日'].map((w, i) => (
                  <option key={w} value={i + 1}>
                    {w}（第{state.currentWeek}周）
                  </option>
                ))}
              </select>
              <select
                className="select"
                value={roomSectionStart}
                onChange={(e) => setRoomSectionStart(Number(e.target.value))}
              >
                <option value={1}>第 1-2 节（上午）</option>
                <option value={3}>第 3-4 节（上午）</option>
                <option value={5}>第 5-6 节（下午）</option>
                <option value={7}>第 7-8 节（下午）</option>
                <option value={9}>第 9-10 节（晚上）</option>
              </select>
            </div>
            <div className="row">
              <select
                className="select"
                style={{ flex: 1 }}
                value={roomBuilding}
                onChange={(e) => setRoomBuilding(e.target.value)}
              >
                {HONGXIANG_BUILDINGS.map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={spaceBusy}
                onClick={handleQueryEmptyRooms}
              >
                <Search size={13} /> {spaceBusy ? '查询中' : '查空教室'}
              </button>
            </div>
            {emptyRooms.length > 0 && (
              <div className="chip-row">
                {emptyRooms.map((r) => (
                  <span key={r.id} className="badge">
                    {r.roomName}
                    {r.seats > 0 ? ` (${r.seats}座)` : ''}
                  </span>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
            <div className="row">
              <button
                type="button"
                className="btn btn-primary btn-sm"
                style={{ flex: 1 }}
                disabled={spaceBusy}
                onClick={handleQueryLibrarySeats}
              >
                <Search size={13} /> {spaceBusy ? '查询中' : '查图书馆余座'}
              </button>
              <a
                href={state.endpoints.librarySeatUrl || 'http://yglib.usc.edu.cn:8081/dbs-navigation'}
                target="_blank"
                rel="noreferrer"
                className="btn btn-soft btn-sm"
                style={{ textDecoration: 'none' }}
              >
                <ExternalLink size={13} /> 打开图书馆入口
              </a>
            </div>
            {librarySeats.length > 0 && (
              <div className="chip-row">
                {librarySeats.map((a) => (
                  <span
                    key={a.id}
                    className={`badge ${a.freeSeats > 0 ? '' : 'badge-amber'}`}
                  >
                    {a.areaName} · 余 {a.freeSeats}
                    {a.totalSeats > 0 ? `/${a.totalSeats}` : ''} 座
                  </span>
                ))}
              </div>
            )}
            <div className="divider" style={{ margin: '2px 0' }} />
            <div className="row" style={{ gap: 6 }}>
              <Timer size={14} color="#d97706" />
              <span className="muted">图书馆保座防违约提醒（提前3分钟推送）：</span>
            </div>
            <div className="chip-row">
              <button
                type="button"
                className="btn btn-soft btn-sm"
                onClick={() => handleSeatReminder('预约签到', 15)}
              >
                签到 15m
              </button>
              <button
                type="button"
                className="btn btn-soft btn-sm"
                onClick={() => handleSeatReminder('短时暂离', 30)}
              >
                暂离 30m
              </button>
              <button
                type="button"
                className="btn btn-soft btn-sm"
                onClick={() => handleSeatReminder('午/晚饭暂离', 60)}
              >
                用餐 60m
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="card">
        <div className="card-header">
          <h2 className="card-title">
            <Compass size={17} color="#0d9488" />
            南华高频入口一键聚合
          </h2>
        </div>
        <div className="grid-2">
          {CAMPUS_PORTALS.map((portal) => (
            <a
              key={portal.name}
              href={portal.url}
              target="_blank"
              rel="noreferrer"
              style={{
                textDecoration: 'none',
                color: 'inherit',
                background: '#f8fafc',
                borderRadius: 12,
                padding: '10px 11px',
                border: '1px solid rgba(15, 23, 42, 0.06)',
                display: 'flex',
                flexDirection: 'column',
                gap: 3,
              }}
            >
              <div className="row-between">
                <strong style={{ fontSize: 13 }}>{portal.name}</strong>
                <ExternalLink size={12} color="#64748b" />
              </div>
              <span className="muted" style={{ fontSize: 11 }}>{portal.desc}</span>
            </a>
          ))}
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <h2 className="card-title">
            <Bus size={17} color="#2563eb" />
            红湘 ⇄ 雨母 校车参考时刻
          </h2>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div className="metric-box">
            <div style={{ fontWeight: 700, fontSize: 13 }}>{SHUTTLE_SCHEDULE.toYumu.label}</div>
            <div style={{ fontSize: 13, marginTop: 4, color: 'var(--primary-dark)', fontWeight: 600 }}>
              {getNextDeparture(SHUTTLE_SCHEDULE.toYumu.times)}
            </div>
            <div className="muted" style={{ marginTop: 3 }}>
              班次：{SHUTTLE_SCHEDULE.toYumu.times.join(' / ')}
            </div>
          </div>

          <div className="metric-box">
            <div style={{ fontWeight: 700, fontSize: 13 }}>{SHUTTLE_SCHEDULE.toHongxiang.label}</div>
            <div style={{ fontSize: 13, marginTop: 4, color: 'var(--primary-dark)', fontWeight: 600 }}>
              {getNextDeparture(SHUTTLE_SCHEDULE.toHongxiang.times)}
            </div>
            <div className="muted" style={{ marginTop: 3 }}>
              班次：{SHUTTLE_SCHEDULE.toHongxiang.times.join(' / ')}
            </div>
          </div>
          <div className="muted">{SHUTTLE_SCHEDULE.toYumu.note}</div>
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <h2 className="card-title">
            <Wifi size={17} color="#0284c7" />
            USC WiFi 快速认证
          </h2>
        </div>
        <p className="muted" style={{ marginTop: 0 }}>
          账号为学号，默认密码通常为身份证后6位（限同时连接2台设备）
        </p>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div className="grid-2">
            <input
              className="input"
              placeholder="学号"
              value={wifiUser}
              onChange={(e) => setWifiUser(e.target.value)}
            />
            <input
              type="password"
              className="input"
              placeholder="校园网密码"
              value={wifiPass}
              onChange={(e) => setWifiPass(e.target.value)}
            />
          </div>
          <button type="button" className="btn btn-primary" onClick={handleWifiLogin}>
            发送认证请求
          </button>
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <h2 className="card-title">
            <Phone size={17} color="#059669" />
            求是园6栋 应急与报修电话
          </h2>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {EMERGENCY_CONTACTS.map((c) => (
            <div key={c.name} className="row-between" style={{ padding: '4px 0' }}>
              <div>
                <div style={{ fontSize: 13, fontWeight: 600 }}>{c.name}</div>
                <div className="muted">{c.detail}</div>
              </div>
              <a
                href={`tel:${c.phone}`}
                className="btn btn-soft btn-sm"
                style={{ textDecoration: 'none', whiteSpace: 'nowrap' }}
              >
                <Phone size={12} /> {c.phone}
              </a>
            </div>
          ))}
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <h2 className="card-title">
            <Settings size={17} color="#475569" />
            接口配置 · 热更新 & 备份
          </h2>
          <div className="row" style={{ gap: 6 }}>
            <button
              type="button"
              className="btn btn-soft btn-sm"
              disabled={otaBusy}
              onClick={handleCheckOta}
            >
              {otaBusy ? '检查中' : `检查更新 v${getCurrentOtaVersion()}`}
            </button>
            <button
              type="button"
              className="btn btn-soft btn-sm"
              onClick={() => setShowConfig((v) => !v)}
            >
              {showConfig ? '收起' : '展开配置'}
            </button>
          </div>
        </div>

        {showConfig && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 12 }}>
            <div className="metric-box">
              <div style={{ fontWeight: 700, fontSize: 12, marginBottom: 6 }}>
                粘贴 Reqable cURL 一键识别填入
              </div>
              <textarea
                className="textarea"
                rows={2}
                placeholder="粘贴 curl 'https://...' -H 'Authorization: ...'"
                value={curlDraft}
                onChange={(e) => setCurlDraft(e.target.value)}
              />
              <div className="row" style={{ marginTop: 6 }}>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  style={{ flex: 1 }}
                  onClick={() => handleApplyCurl('laundry')}
                >
                  填入桓延新盛洗衣机
                </button>
                <button
                  type="button"
                  className="btn btn-soft btn-sm"
                  style={{ flex: 1 }}
                  onClick={() => handleApplyCurl('electricity')}
                >
                  填入电费 URL
                </button>
                <button
                  type="button"
                  className="btn btn-soft btn-sm"
                  style={{ flex: 1 }}
                  onClick={() => handleApplyCurl('library')}
                >
                  填入图书馆选座
                </button>
              </div>
            </div>
            <label className="muted">网页端转发代理 URL（Cloudflare Worker，解决 Safari 跨域/HTTP 限制）</label>
            <input
              className="input"
              placeholder="https://usc-campus-proxy.你的子域.workers.dev"
              value={state.endpoints.proxyUrl}
              onChange={(e) =>
                onUpdateState((prev) => ({
                  ...prev,
                  endpoints: { ...prev.endpoints, proxyUrl: e.target.value },
                }))
              }
            />
            <div>
              <input
                className="input"
                type="password"
                autoComplete="off"
                placeholder={
                  state.endpoints.proxyKey
                    ? `已绑定密钥：${maskSecret(state.endpoints.proxyKey)}`
                    : '可选代理访问密钥 X-Proxy-Key（Worker 配了 PROXY_KEY 再填）'
                }
                value={state.endpoints.proxyKey}
                onChange={(e) =>
                  onUpdateState((prev) => ({
                    ...prev,
                    endpoints: { ...prev.endpoints, proxyKey: e.target.value },
                  }))
                }
              />
              {state.endpoints.proxyKey && (
                <span className="muted" style={{ fontSize: 11 }}>
                  已加密保存：{maskSecret(state.endpoints.proxyKey)}
                </span>
              )}
            </div>
            <div className="row">
              <button
                type="button"
                className="btn btn-primary btn-sm"
                style={{ flex: 1 }}
                disabled={proxyBusy}
                onClick={() => void handleTestProxy()}
              >
                {proxyBusy ? '检测中...' : '测试代理连通'}
              </button>
              <button
                type="button"
                className="btn btn-soft btn-sm"
                style={{ flex: 1 }}
                onClick={handleCopyWebShareLink}
              >
                复制网页专属链接
              </button>
            </div>
            <label className="muted">宿舍楼栋/房间号</label>
            <input
              className="input"
              value={state.endpoints.dormRoom}
              onChange={(e) =>
                onUpdateState((prev) => ({
                  ...prev,
                  endpoints: { ...prev.endpoints, dormRoom: e.target.value },
                }))
              }
            />
            <label className="muted">教务系统地址（强智）</label>
            <input
              className="input"
              value={state.endpoints.jwzxBaseUrl}
              onChange={(e) =>
                onUpdateState((prev) => ({
                  ...prev,
                  endpoints: { ...prev.endpoints, jwzxBaseUrl: e.target.value },
                }))
              }
            />
            <label className="muted">慧生活 798 网关（已内置真实网关，支持首页免抓包短信登录）</label>
            <input
              className="input"
              placeholder="https://i.ilife798.com/api/v1"
              value={state.endpoints.life798.gateway}
              onChange={(e) =>
                onUpdateState((prev) => ({
                  ...prev,
                  endpoints: {
                    ...prev.endpoints,
                    life798: { ...prev.endpoints.life798, gateway: e.target.value },
                  },
                }))
              }
            />
            <div className="grid-2">
              <div>
                <input
                  className="input"
                  type="password"
                  autoComplete="off"
                  placeholder={
                    state.endpoints.life798.token
                      ? `已绑定：${maskSecret(state.endpoints.life798.token)}`
                      : 'Authorization Token（首页登录自动填）'
                  }
                  value={state.endpoints.life798.token}
                  onChange={(e) =>
                    onUpdateState((prev) => ({
                      ...prev,
                      endpoints: {
                        ...prev.endpoints,
                        life798: { ...prev.endpoints.life798, token: e.target.value },
                      },
                    }))
                  }
                />
                {state.endpoints.life798.token && (
                  <span className="muted" style={{ fontSize: 11 }}>
                    已加密保存：{maskSecret(state.endpoints.life798.token)}
                  </span>
                )}
              </div>
              <input
                className="input"
                placeholder="绑定设备号（deviceId）"
                value={state.endpoints.life798.deviceId}
                onChange={(e) =>
                  onUpdateState((prev) => ({
                    ...prev,
                    endpoints: {
                      ...prev.endpoints,
                      life798: { ...prev.endpoints.life798, deviceId: e.target.value },
                    },
                  }))
                }
              />
            </div>
            <label className="muted">电费查询 URL / 桓延新盛（已内置真实后端与求是园6栋ID）</label>
            <input
              className="input"
              placeholder="求是园6栋电费查询接口 URL"
              value={state.endpoints.electricityUrl}
              onChange={(e) =>
                onUpdateState((prev) => ({
                  ...prev,
                  endpoints: { ...prev.endpoints, electricityUrl: e.target.value },
                }))
              }
            />
            <input
              className="input"
              placeholder="https://app.fzairlines.com"
              value={state.endpoints.laundryUrl}
              onChange={(e) =>
                onUpdateState((prev) => ({
                  ...prev,
                  endpoints: { ...prev.endpoints, laundryUrl: e.target.value },
                }))
              }
            />
            <div className="grid-2">
              <div>
                <input
                  className="input"
                  type="password"
                  autoComplete="off"
                  placeholder={
                    state.endpoints.laundryToken
                      ? `已绑定：${maskSecret(state.endpoints.laundryToken)}`
                      : 'X2-AccessToken（首页登录自动填）'
                  }
                  value={state.endpoints.laundryToken}
                  onChange={(e) =>
                    onUpdateState((prev) => ({
                      ...prev,
                      endpoints: { ...prev.endpoints, laundryToken: e.target.value },
                    }))
                  }
                />
                {state.endpoints.laundryToken && (
                  <span className="muted" style={{ fontSize: 11 }}>
                    已保存：{maskSecret(state.endpoints.laundryToken)}
                  </span>
                )}
              </div>
              <input
                className="input"
                placeholder="求是园6栋洗衣房 fid"
                value={state.endpoints.laundryRoomFid}
                onChange={(e) =>
                  onUpdateState((prev) => ({
                    ...prev,
                    endpoints: { ...prev.endpoints, laundryRoomFid: e.target.value },
                  }))
                }
              />
            </div>
            <div className="grid-2">
              <input
                className="input"
                placeholder="图书馆选座接口/网页 URL"
                value={state.endpoints.librarySeatUrl}
                onChange={(e) =>
                  onUpdateState((prev) => ({
                    ...prev,
                    endpoints: { ...prev.endpoints, librarySeatUrl: e.target.value },
                  }))
                }
              />
              <div>
                <input
                  className="input"
                  type="password"
                  autoComplete="off"
                  placeholder={
                    state.endpoints.librarySeatToken
                      ? `已绑定：${maskSecret(state.endpoints.librarySeatToken)}`
                      : '图书馆 Token（可选）'
                  }
                  value={state.endpoints.librarySeatToken}
                  onChange={(e) =>
                    onUpdateState((prev) => ({
                      ...prev,
                      endpoints: { ...prev.endpoints, librarySeatToken: e.target.value },
                    }))
                  }
                />
                {state.endpoints.librarySeatToken && (
                  <span className="muted" style={{ fontSize: 11 }}>
                    已保存：{maskSecret(state.endpoints.librarySeatToken)}
                  </span>
                )}
              </div>
            </div>
            <input
              className="input"
              placeholder="USC WiFi Portal 登录 POST URL"
              value={state.endpoints.wifiPortalUrl}
              onChange={(e) =>
                onUpdateState((prev) => ({
                  ...prev,
                  endpoints: { ...prev.endpoints, wifiPortalUrl: e.target.value },
                }))
              }
            />
          </div>
        )}

        <input
          className="input"
          type="password"
          autoComplete="off"
          style={{ marginBottom: 8 }}
          placeholder="可选备份口令（留空导脱敏 JSON；填口令可导 AES-256 全量备份或解密导入）"
          value={backupPass}
          onChange={(e) => setBackupPass(e.target.value)}
        />
        <div className="row" style={{ marginBottom: 8 }}>
          <button type="button" className="btn btn-soft btn-sm" style={{ flex: 1 }} onClick={() => void handleExportJson()}>
            <Download size={13} /> {backupPass.trim() ? '加密导出' : '脱敏导出 JSON'}
          </button>
          <button type="button" className="btn btn-primary btn-sm" style={{ flex: 1 }} onClick={() => void handleImportJson()}>
            <Upload size={13} /> 导入恢复
          </button>
          <button
            type="button"
            className="btn btn-soft btn-sm"
            onClick={() => {
              onUpdateState(() => DEFAULT_APP_STATE);
              onToast('已重置为药学大一默认示例数据');
            }}
          >
            重置
          </button>
        </div>

        <textarea
          className="textarea"
          rows={3}
          placeholder="导出后的 JSON 会显示在这里，或粘贴旧备份点“导入恢复”..."
          value={backupText}
          onChange={(e) => setBackupText(e.target.value)}
        />
      </div>

      <div className="card">
        <div className="card-header">
          <h3 className="card-title">隐私加密保险箱</h3>
          <span className={`badge ${vaultEnabled ? '' : 'badge-amber'}`}>
            {vaultEnabled ? 'AES-256-GCM 保护中' : '未开启锁屏保护'}
          </span>
        </div>
        <p className="muted" style={{ margin: '0 0 10px', fontSize: 12 }}>
          开启后本地与原生防重签备份全部以 PBKDF2-SHA256 + AES-256-GCM 密文保存，切后台超 60 秒自动锁定并清空内存凭据。
        </p>
        {vaultEnabled ? (
          <div className="row">
            <button type="button" className="btn btn-primary btn-sm" style={{ flex: 1 }} onClick={onLockNow}>
              立即锁屏
            </button>
            <button
              type="button"
              className="btn btn-soft btn-sm"
              style={{ flex: 1 }}
              disabled={vaultBusy}
              onClick={() => void handleToggleVaultDisable()}
            >
              关闭加密锁
            </button>
          </div>
        ) : (
          <div className="row">
            <input
              className="input"
              type="password"
              autoComplete="new-password"
              style={{ flex: 1 }}
              placeholder="设置至少 4 位解锁口令..."
              value={vaultPassInput}
              onChange={(e) => setVaultPassInput(e.target.value)}
            />
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={vaultBusy}
              onClick={() => void handleToggleVaultEnable()}
            >
              {vaultBusy ? '加密中...' : '开启加密'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
