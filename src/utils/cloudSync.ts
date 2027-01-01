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

function translateAuthError(message: string): string {
  const lower = message.toLowerCase();
  if (lower.includes('invalid login credentials')) {
    return 'Email 或密碼錯誤（若是第一次使用，請切換到「註冊新帳號」）。';
  }
  if (lower.includes('user already registered')) {
    return '此 Email 已經註冊過了，請切換到「登入」。';
  }
  if (lower.includes('email not confirmed')) {
    return '此帳號尚未完成信箱確認，請到信箱點確認信，或在 Supabase 關閉 Confirm email。';
  }
  if (lower.includes('password should be at least')) {
    return '密碼長度至少需要 6 個字元。';
  }
  if (lower.includes('rate limit')) {
    return '寄信或操作過於頻繁（免費版每小時最多 2 封），請稍候再試。';
  }
  if (lower.includes('new password should be different')) {
    return '新密碼不能與舊密碼相同，請輸入一組新的密碼。';
  }
  return message;
}

export async function requestPasswordReset(email: string): Promise<void> {
  const cleaned = email.trim().toLowerCase();
  if (!cleaned || !cleaned.includes('@')) {
    throw new Error('請輸入您註冊時使用的 Email 信箱');
  }
  const redirectTo =
    Platform.OS === 'web' && typeof window !== 'undefined'
      ? window.location.origin
      : 'https://quick-ledger-nine.vercel.app';
  const { error } = await supabase.auth.resetPasswordForEmail(cleaned, {
    redirectTo,
  });
  if (error) throw new Error(translateAuthError(error.message));
}

export async function updateUserPassword(newPassword: string): Promise<void> {
  if (!newPassword || newPassword.length < 6) {
    throw new Error('新密碼長度至少需要 6 個字元');
  }
  const { error } = await supabase.auth.updateUser({
    password: newPassword,
  });
  if (error) throw new Error(translateAuthError(error.message));
}

export async function signInWithEmailPassword(
  email: string,
  password: string
): Promise<void> {
  const cleaned = email.trim().toLowerCase();
  if (!cleaned || !cleaned.includes('@')) {
    throw new Error('請輸入有效的 Email 信箱');
  }
  if (!password || password.length < 6) {
    throw new Error('請輸入至少 6 碼的密碼');
  }
  const { error } = await supabase.auth.signInWithPassword({
    email: cleaned,
    password,
  });
  if (error) throw new Error(translateAuthError(error.message));
}

export async function signUpWithEmailPassword(
  email: string,
  password: string
): Promise<{ needsEmailConfirm: boolean }> {
  const cleaned = email.trim().toLowerCase();
  if (!cleaned || !cleaned.includes('@')) {
    throw new Error('請輸入有效的 Email 信箱');
  }
  if (!password || password.length < 6) {
    throw new Error('密碼長度至少需要 6 個字元');
  }
  const { data, error } = await supabase.auth.signUp({
    email: cleaned,
    password,
  });
  if (error) throw new Error(translateAuthError(error.message));
  return { needsEmailConfirm: !data.session };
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
