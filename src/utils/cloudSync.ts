import { Platform } from 'react-native';
import {
  QuickLedgerBackupPayload,
  addTransaction,
  exportFullBackupPayload,
  upsertAutoTransaction,
} from '../db/database';
import { SUPABASE_URL, supabase } from '../lib/supabase';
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

// ---------------------------------------------------------------------------
// 零彈窗背景靜默入帳（Supabase Edge Function + inbox_transactions）
// ---------------------------------------------------------------------------

export const SILENT_CAPTURE_ENDPOINT = `${SUPABASE_URL}/functions/v1/silent-capture`;

function generateWebhookToken(): string {
  const bytes = new Uint8Array(24);
  if (
    typeof globalThis !== 'undefined' &&
    globalThis.crypto &&
    typeof globalThis.crypto.getRandomValues === 'function'
  ) {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function getOrCreateWebhookToken(): Promise<string> {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error('請先登入雲端帳號');

  const { data: existing, error: readErr } = await supabase
    .from('user_webhook_tokens')
    .select('token')
    .eq('user_id', user.id)
    .maybeSingle();

  if (readErr) throw new Error(readErr.message);
  if (existing?.token) return existing.token;

  const token = generateWebhookToken();
  const { error: insertErr } = await supabase
    .from('user_webhook_tokens')
    .insert({ user_id: user.id, token });

  if (insertErr) throw new Error(insertErr.message);
  return token;
}

export async function rotateWebhookToken(): Promise<string> {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error('請先登入雲端帳號');

  const token = generateWebhookToken();
  const nowIso = new Date().toISOString();
  const { error } = await supabase.from('user_webhook_tokens').upsert(
    { user_id: user.id, token, rotated_at: nowIso },
    { onConflict: 'user_id' }
  );
  if (error) throw new Error(error.message);
  return token;
}

export async function syncInboxTransactions(): Promise<{
  synced: number;
  merged: number;
}> {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  const userId = session?.user?.id;
  if (!userId) return { synced: 0, merged: 0 };

  const { data: rows, error } = await supabase
    .from('inbox_transactions')
    .select('id, amount, tx_type, category, note, source, occurred_at')
    .eq('user_id', userId)
    .is('synced_at', null)
    .order('occurred_at', { ascending: true })
    .limit(100);

  if (error || !rows || rows.length === 0) {
    return { synced: 0, merged: 0 };
  }

  let synced = 0;
  let merged = 0;
  const processedIds: number[] = [];

  for (const row of rows) {
    try {
      if (row.tx_type === 'income') {
        await addTransaction(
          row.amount,
          row.category || 'inc_other',
          row.note || '背景入帳收入',
          row.occurred_at,
          undefined,
          row.source || 'shortcut',
          'income'
        );
        synced += 1;
      } else {
        const res = await upsertAutoTransaction({
          amount: row.amount,
          category: row.category || 'other',
          note: row.note || '背景入帳',
          source: row.source || 'shortcut',
          createdAt: row.occurred_at,
        });
        if (res.status === 'merged') merged += 1;
        else synced += 1;
      }
      processedIds.push(row.id);
    } catch {
      // 單筆失敗不中斷其餘同步
    }
  }

  if (processedIds.length > 0) {
    await supabase
      .from('inbox_transactions')
      .update({ synced_at: new Date().toISOString() })
      .in('id', processedIds);
  }

  return { synced, merged };
}

export async function testSilentCapture(
  token: string,
  sampleText: string
): Promise<{ ok: boolean; message: string }> {
  const res = await fetch(SILENT_CAPTURE_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      token,
      text: sampleText,
      source: 'test_button',
    }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    message?: string;
    error?: string;
  };
  if (!res.ok || !data.ok) {
    throw new Error(data.error || '背景入帳測試失敗');
  }
  return { ok: true, message: data.message || '已成功寫入雲端收件匣' };
}

export interface ChannelStatusInfo {
  active: boolean;
  count: number;
  lastAt: string | null;
}

export interface AutomationChannelStatus {
  siri: ChannelStatusInfo;
  email: ChannelStatusInfo;
  apple_pay: ChannelStatusInfo;
  activeCount: number;
}

const EMPTY_AUTOMATION_STATUS: AutomationChannelStatus = {
  siri: { active: false, count: 0, lastAt: null },
  email: { active: false, count: 0, lastAt: null },
  apple_pay: { active: false, count: 0, lastAt: null },
  activeCount: 0,
};

/**
 * 查詢雲端 inbox_transactions，自動偵測 Siri / 銀行信 / Apple Pay 是否已有真實入帳紀錄
 */
export async function fetchAutomationStatus(): Promise<AutomationChannelStatus> {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  const userId = session?.user?.id;
  if (!userId) return EMPTY_AUTOMATION_STATUS;

  const { data: rows, error } = await supabase
    .from('inbox_transactions')
    .select('source, created_at')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(200);

  if (error || !rows || rows.length === 0) {
    return EMPTY_AUTOMATION_STATUS;
  }

  const siri: ChannelStatusInfo = { active: false, count: 0, lastAt: null };
  const email: ChannelStatusInfo = { active: false, count: 0, lastAt: null };
  const apple_pay: ChannelStatusInfo = { active: false, count: 0, lastAt: null };

  for (const row of rows) {
    const src = String(row.source ?? '').toLowerCase();
    const ts = row.created_at ?? null;
    if (src === 'test_button') continue;

    if (src.includes('siri') || src.includes('voice_shortcut')) {
      siri.active = true;
      siri.count += 1;
      if (!siri.lastAt) siri.lastAt = ts;
    }
    if (src.includes('email') || src.includes('sms')) {
      email.active = true;
      email.count += 1;
      if (!email.lastAt) email.lastAt = ts;
    }
    if (src.includes('apple_pay')) {
      apple_pay.active = true;
      apple_pay.count += 1;
      if (!apple_pay.lastAt) apple_pay.lastAt = ts;
    }
  }

  const activeCount = [siri.active, email.active, apple_pay.active].filter(
    Boolean
  ).length;
  return { siri, email, apple_pay, activeCount };
}
