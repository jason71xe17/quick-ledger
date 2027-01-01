import {
  QuickLedgerBackupPayload,
  exportFullBackupPayload,
  restoreFullBackupPayload,
} from '../db/database';
import { getLocalDateString } from './date';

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
 * 網頁版匯出：觸發瀏覽器下載 .json 備份檔（iPhone Safari 會直接存到「檔案」）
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

  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);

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
 * 網頁版挑選備份檔：透過原生瀏覽器 file input 讀取 JSON
 */
export async function pickBackupFile(): Promise<{
  filename: string;
  payload: QuickLedgerBackupPayload;
} | null> {
  return new Promise((resolve, reject) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json,application/json';
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) {
        resolve(null);
        return;
      }
      try {
        const text = await file.text();
        const parsed = JSON.parse(text);
        const valid = validateBackupPayload(parsed);
        if (!valid) {
          reject(new Error('這不是「秒記 QuickLedger」的備份檔'));
          return;
        }
        resolve({ filename: file.name, payload: valid });
      } catch {
        reject(new Error('檔案不是有效的 JSON 格式'));
      }
    };
    input.click();
  });
}

export async function restoreBackupAndReschedule(
  payload: QuickLedgerBackupPayload
): Promise<{
  transactions: number;
  subscriptions: number;
  loans: number;
  dividends: number;
}> {
  return restoreFullBackupPayload(payload);
}
