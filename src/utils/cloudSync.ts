import { Platform } from 'react-native';
import {
  QuickLedgerBackupPayload,
  exportFullBackupPayload,
} from '../db/database';
import { supabase } from '../lib/supabase';
import {
  restoreBackupAndReschedule,
  validateBackupPayload,
} from './backup';

export interface CloudLedgerMeta {
  exists: boolean;
  updatedAt: string | null;
  deviceLabel: string;
  counts?: {
    transactions: number;
    subscriptions: number;
    loans: number;
    dcaPlans: number;
    dividends: number;
  };
  payload?: QuickLedgerBackupPayload;
}

export async function sendEmailOtp(email: string): Promise<void> {
  const cleaned = email.trim().toLowerCase();
  if (!cleaned || !cleaned.includes('@')) {
    throw new Error('請輸入有效的 Email 信箱');
  }
  const { error } = await supabase.auth.signInWithOtp({
    email: cleaned,
    options: {
      shouldCreateUser: true,
    },
  });
  if (error) throw new Error(error.message);
}

export async function verifyEmailOtp(
  email: string,
  token: string
): Promise<void> {
  const cleanedEmail = email.trim().toLowerCase();
  const cleanedToken = token.trim();
  if (!cleanedToken || cleanedToken.length < 6) {
    throw new Error('請輸入信中收到的 6 位數驗證碼');
  }
  const { error } = await supabase.auth.verifyOtp({
    email: cleanedEmail,
    token: cleanedToken,
    type: 'email',
  });
  if (error) throw new Error(error.message);
}

export async function signOutCloud(): Promise<void> {
  const { error } = await supabase.auth.signOut();
  if (error) throw new Error(error.message);
}

export async function fetchCloudLedgerMeta(): Promise<CloudLedgerMeta> {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return { exists: false, updatedAt: null, deviceLabel: '' };
  }

  const { data, error } = await supabase
    .from('user_ledgers')
    .select('payload, updated_at, device_label')
    .eq('user_id', user.id)
    .maybeSingle();

  if (error) throw new Error(error.message);
  if (!data) {
    return { exists: false, updatedAt: null, deviceLabel: '' };
  }

  const valid = validateBackupPayload(data.payload);
  return {
    exists: true,
    updatedAt: data.updated_at ?? null,
    deviceLabel: data.device_label ?? '',
    counts: valid
      ? {
          transactions: valid.data.transactions.length,
          subscriptions: valid.data.subscriptions.length,
          loans: valid.data.loans.length,
          dcaPlans: valid.data.dca_plans?.length ?? 0,
          dividends: valid.data.stock_dividends.length,
        }
      : undefined,
    payload: valid ?? undefined,
  };
}

export async function pushLedgerToCloud(): Promise<CloudLedgerMeta> {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error('請先登入雲端帳號');

  const payload = await exportFullBackupPayload();
  const deviceLabel =
    Platform.OS === 'web'
      ? 'Web PWA'
      : Platform.OS === 'ios'
        ? 'iPhone App'
        : 'Android App';
  const nowIso = new Date().toISOString();

  const { error } = await supabase.from('user_ledgers').upsert(
    {
      user_id: user.id,
      payload,
      schema_version: payload.schemaVersion,
      device_label: deviceLabel,
      updated_at: nowIso,
    },
    { onConflict: 'user_id' }
  );

  if (error) throw new Error(error.message);
  return fetchCloudLedgerMeta();
}

export async function pullLedgerFromCloud(): Promise<{
  transactions: number;
  subscriptions: number;
  loans: number;
  dividends: number;
}> {
  const meta = await fetchCloudLedgerMeta();
  if (!meta.exists || !meta.payload) {
    throw new Error('雲端目前還沒有備份資料，請先在舊裝置按「上傳本機到雲端」。');
  }
  return restoreBackupAndReschedule(meta.payload);
}
