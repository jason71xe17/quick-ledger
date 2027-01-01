export function configureNotificationHandler(): void {
  // Web PWA 版不需原生通知設定
}

export async function ensureNotificationPermission(): Promise<boolean> {
  return false;
}

export function computeReminderDayOfMonth(
  paymentDay: number,
  daysBefore: number
): number {
  const clampedPayment = Math.min(31, Math.max(1, Math.round(paymentDay)));
  const clampedBefore = Math.min(15, Math.max(0, Math.round(daysBefore)));
  const diff = clampedPayment - clampedBefore;
  if (diff >= 1) return Math.min(28, diff);
  return Math.max(1, Math.min(28, 30 + diff));
}

export async function cancelScheduledReminder(
  _notificationId?: string | null
): Promise<void> {
  // no-op on web
}

export async function scheduleLoanBalanceReminder(params: {
  loanName: string;
  monthlyPayment: number;
  paymentDay: number;
  remindDaysBefore: number;
  previousNotificationId?: string | null;
}): Promise<{
  notificationId: string | null;
  remindDay: number;
  permissionDenied: boolean;
}> {
  return {
    notificationId: null,
    remindDay: computeReminderDayOfMonth(
      params.paymentDay,
      params.remindDaysBefore
    ),
    permissionDenied: false,
  };
}

export async function sendTestLoanReminder(_params: {
  loanName: string;
  monthlyPayment: number;
  paymentDay: number;
  remindDaysBefore: number;
}): Promise<boolean> {
  return false;
}
