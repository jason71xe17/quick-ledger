import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient } from '@supabase/supabase-js';
import { Platform } from 'react-native';

export const SUPABASE_URL = 'https://yuhxyomzfbftqvqqwwuv.supabase.co';
// 僅使用公開 Publishable Key（安全用於前端，所有資料存取由 Postgres RLS 保護）
export const SUPABASE_PUBLISHABLE_KEY =
  'sb_publishable_u5xyDV_GXD-V0LoUv6X2Dw_Dnrb9oiJ';

export const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: {
    storage: Platform.OS === 'web' ? undefined : AsyncStorage,
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: Platform.OS === 'web',
  },
});
