import * as Notifications from 'expo-notifications';
import { formatCurrency } from '../theme';

let handlerConfigured = false;

/**
 * 設定前景通知行為：讓 App 在開啟狀態下也能跳出橫幅與提示音（方便測試提醒）
 */
export function configureNotificationHandler(): void {
  if (handlerConfigured) return;
  handlerConfigured = true;
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    }),
  });
}

export async function ensureNotificationPermission(): Promise<boolean> {
  const existing = await Notifications.getPermissionsAsync();
  if (existing.granted) return true;
  const requested = await Notifications.requestPermissionsAsync();
  return requested.granted;
}

/**
 * 計算每月提醒日（例如每月 15 號扣款、前 3 天提醒 → 每月 12 號；
 * 若跨月如每月 2 號扣款、前 3 天提醒 → 以每月 28 號為安全跨月提醒日）
 */
export function computeReminderDayOfMonth(
  paymentDay: number,
  daysBefore: number
): number {
  const clampedPayment = Math.min(31, Math.max(1, Math.round(paymentDay)));
  const clampedBefore = Math.min(15, Math.max(0, Math.round(daysBefore)));
  const diff = clampedPayment - clampedBefore;
  if (diff >= 1) {
    // 避開小月無 29/30/31 號導致不觸發的問題，上限夾在 28 號以確保每個月都會穩定觸發
    return Math.min(28, diff);
  }
  return Math.max(1, Math.min(28, 30 + diff));
}

export async function cancelScheduledReminder(
  notificationId?: string | null
): Promise<void> {
  if (!notificationId) return;
  try {
    await Notifications.cancelScheduledNotificationAsync(notificationId);
  } catch {
    // 忽略已失效或不存在的通知 ID
  }
}

/**
 * 排程每月固定貸款扣款餘額確認通知（早上 09:00）
 */
export async function scheduleLoanBalanceReminder(params: {
  loanName: string;
  monthlyPayment: number;
  paymentDay: number;
  remindDaysBefore: number;
  previousNotificationId?: string | null;
}): Promise<{ notificationId: string | null; remindDay: number; permissionDenied: boolean }> {
  await cancelScheduledReminder(params.previousNotificationId);

  const granted = await ensureNotificationPermission();
  const remindDay = computeReminderDayOfMonth(
    params.paymentDay,
    params.remindDaysBefore
  );
  if (!granted) {
    return { notificationId: null, remindDay, permissionDenied: true };
  }

  const leadText =
    params.remindDaysBefore === 0
      ? `今天（每月 ${params.paymentDay} 號）`
      : `還有 ${params.remindDaysBefore} 天（每月 ${params.paymentDay} 號）`;

  const notificationId = await Notifications.scheduleNotificationAsync({
    content: {
      title: `🏦 貸款扣款提醒：${params.loanName}`,
      body: `${leadText}即將扣款 ${formatCurrency(
        params.monthlyPayment
      )}，請確認扣款銀行帳戶餘額充足！`,
      sound: 'default',
    },
    trigger: {
      type: Notifications.SchedulableTriggerInputTypes.MONTHLY,
      day: remindDay,
      hour: 9,
      minute: 0,
    },
  });

  return { notificationId, remindDay, permissionDenied: false };
}

/**
 * 3 秒後立刻發送一則測試通知，讓使用者在 iPhone 上確認通知橫幅與權限正常
 */
export async function sendTestLoanReminder(params: {
  loanName: string;
  monthlyPayment: number;
  paymentDay: number;
  remindDaysBefore: number;
}): Promise<boolean> {
  const granted = await ensureNotificationPermission();
  if (!granted) return false;

  const leadText =
    params.remindDaysBefore === 0
      ? `今天（每月 ${params.paymentDay} 號）`
      : `還有 ${params.remindDaysBefore} 天（每月 ${params.paymentDay} 號）`;

  await Notifications.scheduleNotificationAsync({
    content: {
      title: `🏦 貸款扣款提醒（測試）：${params.loanName}`,
      body: `${leadText}即將扣款 ${formatCurrency(
        params.monthlyPayment
      )}，請確認扣款銀行帳戶餘額充足！`,
      sound: 'default',
    },
    trigger: {
      type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL,
      seconds: 3,
      repeats: false,
    },
  });

  return true;
}
