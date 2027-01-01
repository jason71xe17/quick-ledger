import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { supabase } from '../lib/supabase';
import { Colors, Shadows } from '../theme';
import {
  CloudLedgerMeta,
  fetchCloudLedgerMeta,
  pullLedgerFromCloud,
  pushLedgerToCloud,
  sendEmailOtp,
  signOutCloud,
  verifyEmailOtp,
} from '../utils/cloudSync';

interface CloudAccountCardProps {
  onDataRestored: () => void;
  defaultExpanded?: boolean;
}

function formatCloudTime(iso: string | null): string {
  if (!iso) return '尚未備份';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 16);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
}

export const CloudAccountCard: React.FC<CloudAccountCardProps> = ({
  onDataRestored,
  defaultExpanded = false,
}) => {
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [cloudMeta, setCloudMeta] = useState<CloudLedgerMeta | null>(null);
  const [loading, setLoading] = useState(false);

  // Email OTP Login form
  const [emailInput, setEmailInput] = useState('');
  const [otpInput, setOtpInput] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [expandedLogin, setExpandedLogin] = useState(defaultExpanded);

  const refreshCloudMeta = useCallback(async () => {
    try {
      const meta = await fetchCloudLedgerMeta();
      setCloudMeta(meta);
    } catch {
      // 網路離線時忽略，不影響本機使用
    }
  }, []);

  useEffect(() => {
    let mounted = true;
    supabase.auth.getSession().then(({ data }) => {
      if (!mounted) return;
      const email = data.session?.user?.email ?? null;
      setUserEmail(email);
      if (email) refreshCloudMeta();
    });

    const { data: listener } = supabase.auth.onAuthStateChange(
      (_event, session) => {
        const email = session?.user?.email ?? null;
        setUserEmail(email);
        if (email) {
          setOtpSent(false);
          setOtpInput('');
          setExpandedLogin(false);
          refreshCloudMeta();
        } else {
          setCloudMeta(null);
        }
      }
    );

    return () => {
      mounted = false;
      listener.subscription.unsubscribe();
    };
  }, [refreshCloudMeta]);

  const handleSendOtp = async () => {
    setLoading(true);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    try {
      await sendEmailOtp(emailInput);
      setOtpSent(true);
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      Alert.alert(
        '驗證碼已寄出',
        `請到 ${emailInput.trim()} 收信（若沒看到請檢查垃圾信箱），並輸入信中的 6 位數驗證碼！`
      );
    } catch (err) {
      Alert.alert('寄送失敗', String(err instanceof Error ? err.message : err));
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async () => {
    setLoading(true);
    try {
      await verifyEmailOtp(emailInput, otpInput);
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (err) {
      Alert.alert('驗證失敗', String(err instanceof Error ? err.message : err));
    } finally {
      setLoading(false);
    }
  };

  const handlePushCloud = async () => {
    setLoading(true);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    try {
      const meta = await pushLedgerToCloud();
      setCloudMeta(meta);
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      Alert.alert(
        '雲端同步成功',
        `已將本機所有資料安全備份至雲端（${formatCloudTime(meta.updatedAt)}）！`
      );
    } catch (err) {
      Alert.alert('上傳失敗', String(err instanceof Error ? err.message : err));
    } finally {
      setLoading(false);
    }
  };

  const handlePullCloud = () => {
    if (!cloudMeta?.exists || !cloudMeta.counts) {
      Alert.alert('雲端尚無資料', '請先在有資料的手機按「上傳本機到雲端」。');
      return;
    }
    const c = cloudMeta.counts;
    Alert.alert(
      '從雲端還原到此裝置？',
      `雲端備份時間：${formatCloudTime(cloudMeta.updatedAt)}\n\n將下載還原：\n• 記帳 ${c.transactions} 筆\n• 訂閱 ${c.subscriptions} 筆\n• 貸款 ${c.loans} 筆\n• 定期定額 ${c.dcaPlans} 筆\n• 股息 ${c.dividends} 筆\n\n⚠️ 會覆蓋目前這支手機的本機資料`,
      [
        { text: '取消', style: 'cancel' },
        {
          text: '確定下載還原',
          style: 'destructive',
          onPress: async () => {
            setLoading(true);
            try {
              await pullLedgerFromCloud();
              await Haptics.notificationAsync(
                Haptics.NotificationFeedbackType.Success
              );
              onDataRestored();
              Alert.alert('還原完成', '已成功從雲端同步所有帳本資料到這支手機！');
            } catch (err) {
              Alert.alert(
                '還原失敗',
                String(err instanceof Error ? err.message : err)
              );
            } finally {
              setLoading(false);
            }
          },
        },
      ]
    );
  };

  const handleSignOut = () => {
    Alert.alert(
      '確定登出雲端帳號？',
      '登出後不會刪除你這支手機的本機資料，隨時可再重新登入同步。',
      [
        { text: '取消', style: 'cancel' },
        {
          text: '登出',
          style: 'destructive',
          onPress: async () => {
            await signOutCloud();
            Haptics.selectionAsync();
          },
        },
      ]
    );
  };

  if (userEmail) {
    return (
      <View style={styles.signedInCard}>
        <View style={styles.signedInHeader}>
          <View style={styles.userBadgeRow}>
            <View style={styles.onlineDot} />
            <View style={{ flex: 1 }}>
              <Text style={styles.signedInTitle}>雲端帳號已連線</Text>
              <Text style={styles.signedInEmail} numberOfLines={1}>
                {userEmail}
              </Text>
            </View>
          </View>
          <Pressable onPress={handleSignOut} hitSlop={8}>
            <Text style={styles.signOutText}>登出</Text>
          </Pressable>
        </View>

        <View style={styles.metaBox}>
          <Text style={styles.metaLine}>
            雲端最新備份：{formatCloudTime(cloudMeta?.updatedAt ?? null)}
            {cloudMeta?.deviceLabel ? `（${cloudMeta.deviceLabel}）` : ''}
          </Text>
          {cloudMeta?.counts ? (
            <Text style={styles.metaCounts}>
              記帳 {cloudMeta.counts.transactions} ｜ 訂閱{' '}
              {cloudMeta.counts.subscriptions} ｜ 貸款 {cloudMeta.counts.loans}{' '}
              ｜ 定期定額 {cloudMeta.counts.dcaPlans} ｜ 股息{' '}
              {cloudMeta.counts.dividends}
            </Text>
          ) : null}
        </View>

        <View style={styles.syncBtnRow}>
          <Pressable
            style={({ pressed }) => [
              styles.pushBtn,
              pressed && { opacity: 0.85 },
              loading && { opacity: 0.6 },
            ]}
            onPress={handlePushCloud}
            disabled={loading}
          >
            {loading ? (
              <ActivityIndicator size="small" color="#0F172A" />
            ) : (
              <>
                <Ionicons name="cloud-upload-outline" size={16} color="#0F172A" />
                <Text style={styles.pushBtnText}>上傳本機到雲端</Text>
              </>
            )}
          </Pressable>

          <Pressable
            style={({ pressed }) => [
              styles.pullBtn,
              pressed && { opacity: 0.8 },
              loading && { opacity: 0.6 },
            ]}
            onPress={handlePullCloud}
            disabled={loading}
          >
            <Ionicons name="cloud-download-outline" size={16} color="#F8FAFC" />
            <Text style={styles.pullBtnText}>從雲端下載還原</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  return (
    <View style={styles.card}>
      <Pressable
        style={styles.collapseHeader}
        onPress={() => {
          Haptics.selectionAsync();
          setExpandedLogin((v) => !v);
        }}
      >
        <View style={styles.iconCircle}>
          <Ionicons name="cloud-outline" size={20} color={Colors.primary} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>雲端帳號同步（選用）</Text>
          <Text style={styles.subtitle}>
            免登入即可使用；用 Email 驗證碼登入可跨手機自動同步
          </Text>
        </View>
        <Ionicons
          name={expandedLogin ? 'chevron-up' : 'chevron-down'}
          size={18}
          color={Colors.inkMuted}
        />
      </Pressable>

      {expandedLogin ? (
        <View style={styles.loginForm}>
          <Text style={styles.fieldLabel}>Email 信箱（免記密碼，寄送 6 碼驗證碼）</Text>
          <TextInput
            style={styles.input}
            value={emailInput}
            onChangeText={setEmailInput}
            placeholder="name@example.com"
            placeholderTextColor={Colors.inkMuted}
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
          />

          {!otpSent ? (
            <Pressable
              style={({ pressed }) => [
                styles.primaryBtn,
                pressed && { opacity: 0.85 },
                loading && { opacity: 0.6 },
              ]}
              onPress={handleSendOtp}
              disabled={loading}
            >
              {loading ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <>
                  <Ionicons name="mail-outline" size={16} color="#FFFFFF" />
                  <Text style={styles.primaryBtnText}>寄送 6 位數驗證碼</Text>
                </>
              )}
            </Pressable>
          ) : (
            <View style={styles.otpBlock}>
              <Text style={styles.fieldLabel}>輸入信箱收到的 6 位數驗證碼</Text>
              <TextInput
                style={styles.otpInput}
                value={otpInput}
                onChangeText={(t) => setOtpInput(t.replace(/[^0-9]/g, ''))}
                placeholder="000000"
                placeholderTextColor={Colors.inkMuted}
                keyboardType="number-pad"
                maxLength={8}
              />
              <View style={styles.otpBtnRow}>
                <Pressable
                  style={styles.resendBtn}
                  onPress={handleSendOtp}
                  disabled={loading}
                >
                  <Text style={styles.resendBtnText}>重寄驗證碼</Text>
                </Pressable>
                <Pressable
                  style={[styles.verifyBtn, loading && { opacity: 0.6 }]}
                  onPress={handleVerifyOtp}
                  disabled={loading}
                >
                  {loading ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <Text style={styles.primaryBtnText}>驗證並登入</Text>
                  )}
                </Pressable>
              </View>
            </View>
          )}
        </View>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  card: {
    backgroundColor: Colors.surface,
    borderRadius: 16,
    padding: 14,
    marginBottom: 14,
    ...Shadows.card,
  },
  collapseHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  iconCircle: {
    width: 38,
    height: 38,
    borderRadius: 11,
    backgroundColor: Colors.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    fontSize: 14,
    fontWeight: '700',
    color: Colors.ink,
  },
  subtitle: {
    fontSize: 12,
    color: Colors.inkMuted,
    marginTop: 2,
  },
  loginForm: {
    marginTop: 14,
    paddingTop: 14,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: Colors.border,
  },
  fieldLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: Colors.inkSecondary,
    marginBottom: 6,
  },
  input: {
    backgroundColor: Colors.background,
    borderRadius: 11,
    borderWidth: 1,
    borderColor: Colors.border,
    paddingHorizontal: 12,
    paddingVertical: 11,
    fontSize: 15,
    color: Colors.ink,
    marginBottom: 10,
  },
  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: Colors.primary,
    paddingVertical: 11,
    borderRadius: 11,
  },
  primaryBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
  otpBlock: {
    marginTop: 4,
  },
  otpInput: {
    backgroundColor: Colors.background,
    borderRadius: 11,
    borderWidth: 1,
    borderColor: Colors.primary,
    paddingHorizontal: 14,
    paddingVertical: 11,
    fontSize: 22,
    fontWeight: '800',
    letterSpacing: 6,
    textAlign: 'center',
    color: Colors.ink,
    marginBottom: 10,
    fontVariant: ['tabular-nums'],
  },
  otpBtnRow: {
    flexDirection: 'row',
    gap: 8,
  },
  resendBtn: {
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderRadius: 11,
    backgroundColor: Colors.surfaceMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  resendBtnText: {
    fontSize: 13,
    fontWeight: '600',
    color: Colors.inkSecondary,
  },
  verifyBtn: {
    flex: 1,
    backgroundColor: Colors.primary,
    paddingVertical: 11,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  signedInCard: {
    backgroundColor: Colors.cardDark,
    borderRadius: 18,
    padding: 16,
    marginBottom: 14,
    ...Shadows.floating,
  },
  signedInHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  userBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
    marginRight: 8,
  },
  onlineDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: '#34D399',
  },
  signedInTitle: {
    color: '#94A3B8',
    fontSize: 11,
    fontWeight: '600',
  },
  signedInEmail: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
  signOutText: {
    color: '#FCA5A5',
    fontSize: 13,
    fontWeight: '700',
  },
  metaBox: {
    backgroundColor: Colors.cardDarkSecondary,
    borderRadius: 12,
    padding: 10,
    marginBottom: 12,
  },
  metaLine: {
    color: '#E2E8F0',
    fontSize: 12,
    fontWeight: '600',
  },
  metaCounts: {
    color: '#94A3B8',
    fontSize: 11,
    marginTop: 3,
    fontVariant: ['tabular-nums'],
  },
  syncBtnRow: {
    flexDirection: 'row',
    gap: 8,
  },
  pushBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: '#5EEAD4',
    paddingVertical: 10,
    borderRadius: 11,
  },
  pushBtnText: {
    color: '#0F172A',
    fontSize: 13,
    fontWeight: '700',
  },
  pullBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: Colors.cardDarkSecondary,
    borderWidth: 1,
    borderColor: '#334155',
    paddingVertical: 10,
    borderRadius: 11,
  },
  pullBtnText: {
    color: '#F8FAFC',
    fontSize: 13,
    fontWeight: '700',
  },
});
