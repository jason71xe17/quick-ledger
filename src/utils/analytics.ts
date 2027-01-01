import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import { supabase } from '../lib/supabase';

/**
 * 雙軌產品分析（完全不影響離線記帳速度、失敗靜默忽略）：
 * 1. 輕量自建版：寫入 Supabase `public.app_events`（立即生效，直接用 SQL 查詢）
 * 2. 專業圖表版：PostHog `/capture/` HTTP API（填入免費 phc_... Project API Key 即啟用）
 */

const DEVICE_ID_STORAGE_KEY = 'ql_anon_device_id_v1';

// 若申請了免費 PostHog 帳號（https://posthog.com），把 phc_ 開頭的 Project API Key 貼到這裡（或設 EXPO_PUBLIC_POSTHOG_KEY）
export const POSTHOG_API_KEY: string =
  process.env.EXPO_PUBLIC_POSTHOG_KEY ?? '';
export const POSTHOG_HOST: string =
  process.env.EXPO_PUBLIC_POSTHOG_HOST ?? 'https://us.i.posthog.com';

let cachedDeviceId: string | null = null;
let cachedUserId: string | null = null;

function generateAnonId(): string {
  const rand = () =>
    Math.floor((1 + Math.random()) * 0x10000000)
      .toString(16)
      .slice(1);
  return `dev_${Date.now().toString(36)}_${rand()}${rand()}`;
}

async function getDeviceId(): Promise<string> {
  if (cachedDeviceId) return cachedDeviceId;

  try {
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      const existing = window.localStorage.getItem(DEVICE_ID_STORAGE_KEY);
      if (existing && existing.length >= 8) {
        cachedDeviceId = existing;
        return existing;
      }
      const created = generateAnonId();
      window.localStorage.setItem(DEVICE_ID_STORAGE_KEY, created);
      cachedDeviceId = created;
      return created;
    }

    const existing = await AsyncStorage.getItem(DEVICE_ID_STORAGE_KEY);
    if (existing && existing.length >= 8) {
      cachedDeviceId = existing;
      return existing;
    }
    const created = generateAnonId();
    await AsyncStorage.setItem(DEVICE_ID_STORAGE_KEY, created);
    cachedDeviceId = created;
    return created;
  } catch {
    cachedDeviceId = generateAnonId();
    return cachedDeviceId;
  }
}

export function setAnalyticsUserId(userId: string | null): void {
  cachedUserId = userId;
}

/**
 * 紀錄匿名使用事件（只記行為類型與分頁，不記金額或私密備註）
 */
export function trackEvent(
  eventName: string,
  props: Record<string, string | number | boolean | null | undefined> = {}
): void {
  void (async () => {
    try {
      const deviceId = await getDeviceId();
      const platform = Platform.OS;

      // 過濾 undefined 值，保持 jsonb 乾淨
      const cleanProps: Record<string, string | number | boolean | null> = {};
      for (const [k, v] of Object.entries(props)) {
        if (v !== undefined) cleanProps[k] = v;
      }

      // 1. 輕量自建版：寫入 Supabase app_events（僅 INSERT 權限，無法讀取他人資料）
      const supabasePromise = supabase.from('app_events').insert({
        device_id: deviceId,
        user_id: cachedUserId,
        event_name: eventName.slice(0, 64),
        platform: platform.slice(0, 16),
        props: cleanProps,
      });

      // 2. 專業圖表版：PostHog HTTP Capture API（Web + iOS + Android 通用）
      const posthogPromise =
        POSTHOG_API_KEY && typeof fetch === 'function'
          ? fetch(`${POSTHOG_HOST.replace(/\/$/, '')}/capture/`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                api_key: POSTHOG_API_KEY,
                event: eventName,
                distinct_id: cachedUserId ?? deviceId,
                properties: {
                  ...cleanProps,
                  platform,
                  device_id: deviceId,
                  is_signed_in: Boolean(cachedUserId),
                  $lib: 'quick-ledger',
                },
                timestamp: new Date().toISOString(),
              }),
            })
          : Promise.resolve();

      await Promise.allSettled([supabasePromise, posthogPromise]);
    } catch {
      // 離線或網路異常時完全靜默，絕不影響記帳操作
    }
  })();
}

/**
 * 登入時把匿名裝置 ID 與使用者帳號在 PostHog 串接起來
 */
export function identifyAnalyticsUser(userId: string): void {
  cachedUserId = userId;
  if (!POSTHOG_API_KEY || typeof fetch !== 'function') return;

  void (async () => {
    try {
      const deviceId = await getDeviceId();
      await fetch(`${POSTHOG_HOST.replace(/\/$/, '')}/capture/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          api_key: POSTHOG_API_KEY,
          event: '$identify',
          distinct_id: userId,
          properties: {
            $anon_distinct_id: deviceId,
            platform: Platform.OS,
          },
          timestamp: new Date().toISOString(),
        }),
      });
    } catch {
      // ignore
    }
  })();
}
