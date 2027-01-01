import * as DocumentPicker from 'expo-document-picker';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import {
  QuickLedgerBackupPayload,
  exportFullBackupPayload,
  getAllLoans,
  restoreFullBackupPayload,
  setLoanNotificationId,
} from '../db/database';
import { getLocalDateString } from './date';
import { scheduleLoanBalanceReminder } from './notifications';

export function validateBackupPayload(
  raw: unknown
): QuickLedgerBackupPayload | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (obj.app !== 'QuickLedger' || !obj.data || typeof obj.data !== 'object') {
    return null;
  }
  const data = obj.data as Record<string, unknown>;
  if (
    !Array.isArray(data.transactions) ||
    !Array.isArray(data.subscriptions) ||
    !Array.isArray(data.loans) ||
    !Array.isArray(data.stock_dividends)
  ) {
    return null;
  }
  return obj as unknown as QuickLedgerBackupPayload;
}

/**
 * 匯出完整 JSON 備份檔並呼叫 iOS 原生分享選單（可存進 iCloud Drive / 檔案 / AirDrop）
 */
export async function exportAndShareBackup(): Promise<{
  filename: string;
  counts: {
    transactions: number;
    subscriptions: number;
    loans: number;
    dividends: number;
  };
}> {
  const payload = await exportFullBackupPayload();
  const dateStamp = getLocalDateString().replace(/-/g, '');
  const filename = `QuickLedger_Backup_${dateStamp}.json`;
  const file = new File(Paths.cache, filename);
  file.write(JSON.stringify(payload, null, 2));

  const canShare = await Sharing.isAvailableAsync();
  if (!canShare) {
    throw new Error('此裝置不支援檔案分享功能');
  }

  await Sharing.shareAsync(file.uri, {
    mimeType: 'application/json',
    UTI: 'public.json',
    dialogTitle: '儲存秒記備份檔到檔案 / iCloud',
  });

  return {
    filename,
    counts: {
      transactions: payload.data.transactions.length,
      subscriptions: payload.data.subscriptions.length,
      loans: payload.data.loans.length,
      dividends: payload.data.stock_dividends.length,
    },
  };
}

/**
 * 讓使用者從 iPhone「檔案 / iCloud Drive」挑選備份檔並回傳解析後的資料
 */
export async function pickBackupFile(): Promise<{
  filename: string;
  payload: QuickLedgerBackupPayload;
} | null> {
  const picked = await DocumentPicker.getDocumentAsync({
    type: ['application/json', 'public.json', 'text/plain', '*/*'],
    copyToCacheDirectory: true,
    multiple: false,
  });

  if (picked.canceled || !picked.assets || picked.assets.length === 0) {
    return null;
  }

  const asset = picked.assets[0];
  const text = await new File(asset.uri).text();
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('檔案不是有效的 JSON 格式');
  }

  const valid = validateBackupPayload(parsed);
  if (!valid) {
    throw new Error('這不是「秒記 QuickLedger」的備份檔');
  }

  return { filename: asset.name || 'backup.json', payload: valid };
}

/**
 * 執行完整還原並自動為新手機重新排程貸款餘額提醒
 */
export async function restoreBackupAndReschedule(
  payload: QuickLedgerBackupPayload
): Promise<{
  transactions: number;
  subscriptions: number;
  loans: number;
  dividends: number;
}> {
  const counts = await restoreFullBackupPayload(payload);

  // 還原後自動幫啟用中的貸款重新排程本機提醒通知
  const restoredLoans = await getAllLoans();
  for (const loan of restoredLoans) {
    if (loan.is_active === 1 && loan.remind_enabled === 1) {
      try {
        const res = await scheduleLoanBalanceReminder({
          loanName: loan.name,
          monthlyPayment: loan.monthly_payment,
          paymentDay: loan.payment_day,
          remindDaysBefore: loan.remind_days_before,
        });
        if (res.notificationId) {
          await setLoanNotificationId(loan.id, res.notificationId);
        }
      } catch {
        // 若尚未授權通知則略過，不影響資料還原
      }
    }
  }

  return counts;
}
