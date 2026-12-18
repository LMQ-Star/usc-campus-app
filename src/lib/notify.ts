import { LocalNotifications } from '@capacitor/local-notifications';

/** Schedule a local device notification with browser Notification API fallback. */
export async function scheduleLocalReminder(
  id: number,
  title: string,
  body: string,
  delaySeconds: number
): Promise<{ ok: boolean; mode: 'native' | 'web' | 'none'; message: string }> {
  const fireAt = new Date(Date.now() + Math.max(1, delaySeconds) * 1000);

  try {
    const perm = await LocalNotifications.requestPermissions();
    if (perm.display === 'granted') {
      await LocalNotifications.schedule({
        notifications: [
          {
            id,
            title,
            body,
            schedule: { at: fireAt },
          },
        ],
      });
      return { ok: true, mode: 'native', message: `已设定提醒：${title}` };
    }
  } catch {
    // Fall back to Web Notification API when running in desktop/mobile browser.
  }

  if (typeof window !== 'undefined' && 'Notification' in window) {
    const permission =
      Notification.permission === 'granted'
        ? 'granted'
        : await Notification.requestPermission();
    if (permission === 'granted') {
      window.setTimeout(() => {
        new Notification(title, { body });
      }, Math.max(1, delaySeconds) * 1000);
      return { ok: true, mode: 'web', message: `已设定网页提醒：${title}` };
    }
  }

  return {
    ok: false,
    mode: 'none',
    message: '未授予通知权限，将在页面内倒计时提示',
  };
}
