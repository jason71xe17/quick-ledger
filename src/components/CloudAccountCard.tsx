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
import { trackEvent } from '../utils/analytics';
import {
  CloudLedgerMeta,
  fetchCloudLedgerMeta,
  pullLedgerFromCloud,
  pushLedgerToCloud,
  requestPasswordReset,
  signInWithEmailPassword,
  signOutCloud,
  signUpWithEmailPassword,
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

  // Email + Password Login/SignUp/Reset form
  const [authMode, setAuthMode] = useState<'login' | 'signup' | 'reset'>('login');
  const [emailInput, setEmailInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [showPassword, setShowPassword] = useState(false);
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
          setPasswordInput('');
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

  const handleSubmitAuth = async () => {
    setLoading(true);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    try {
      if (authMode === 'reset') {
        await requestPasswordReset(emailInput);
        await Haptics.notificationAsync(
          Haptics.NotificationFeedbackType.Success
        );
        Alert.alert(
          '重設密碼信已寄出',
          `已寄送重設連結到 ${emailInput.trim()}（若沒看到請檢查垃圾信箱）。點擊信中連結後即可直接設定新密碼！`
        );
        setAuthMode('login');
      } else if (authMode === 'login') {
        await signInWithEmailPassword(emailInput, passwordInput);
        trackEvent('auth_login');
        await Haptics.notificationAsync(
          Haptics.NotificationFeedbackType.Success
        );
      } else {
        const { needsEmailConfirm } = await signUpWithEmailPassword(
          emailInput,
          passwordInput
        );
        trackEvent('auth_signup');
        await Haptics.notificationAsync(
          Haptics.NotificationFeedbackType.Success
        );
        if (needsEmailConfirm) {
          Alert.alert(
            '註冊成功，請確認信箱',
            `已寄送確認信至 ${emailInput.trim()}，點擊確認後即可回來登入。`
          );
          setAuthMode('login');
        }
      }
    } catch (err) {
      Alert.alert(
        authMode === 'reset'
          ? '寄送失敗'
          : authMode === 'login'
            ? '登入失敗'
            : '註冊失敗',
        String(err instanceof Error ? err.message : err)
      );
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
      trackEvent('cloud_sync_push');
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
              trackEvent('cloud_sync_pull');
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
            免登入即可使用；登入帳號可跨手機備份與還原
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
          {authMode === 'reset' ? (
            <View style={styles.resetHeaderRow}>
              <Text style={styles.resetTitle}>重設密碼</Text>
              <Pressable
                onPress={() => {
                  Haptics.selectionAsync();
                  setAuthMode('login');
                }}
                hitSlop={8}
              >
                <Text style={styles.linkText}>返回登入</Text>
              </Pressable>
            </View>
          ) : (
            <View style={styles.modeSwitch}>
              <Pressable
                style={[
                  styles.modeBtn,
                  authMode === 'login' && styles.modeBtnActive,
                ]}
                onPress={() => {
                  Haptics.selectionAsync();
                  setAuthMode('login');
                }}
              >
                <Text
                  style={[
                    styles.modeBtnText,
                    authMode === 'login' && styles.modeBtnTextActive,
                  ]}
                >
                  登入
                </Text>
              </Pressable>
              <Pressable
                style={[
                  styles.modeBtn,
                  authMode === 'signup' && styles.modeBtnActive,
                ]}
                onPress={() => {
                  Haptics.selectionAsync();
                  setAuthMode('signup');
                }}
              >
                <Text
                  style={[
                    styles.modeBtnText,
                    authMode === 'signup' && styles.modeBtnTextActive,
                  ]}
                >
                  註冊新帳號
                </Text>
              </Pressable>
            </View>
          )}

          <Text style={styles.fieldLabel}>Email 信箱</Text>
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

          {authMode !== 'reset' ? (
            <>
              <View style={styles.passwordLabelRow}>
                <Text style={styles.fieldLabel}>密碼（至少 6 碼）</Text>
                {authMode === 'login' ? (
                  <Pressable
                    onPress={() => {
                      Haptics.selectionAsync();
                      setAuthMode('reset');
                    }}
                    hitSlop={8}
                  >
                    <Text style={styles.linkText}>忘記密碼？</Text>
                  </Pressable>
                ) : null}
              </View>
              <View style={styles.passwordWrap}>
                <TextInput
                  style={styles.passwordInput}
                  value={passwordInput}
                  onChangeText={setPasswordInput}
                  placeholder="輸入密碼"
                  placeholderTextColor={Colors.inkMuted}
                  secureTextEntry={!showPassword}
                  autoCapitalize="none"
                  autoCorrect={false}
                />
                <Pressable
                  style={styles.eyeBtn}
                  onPress={() => setShowPassword((v) => !v)}
                  hitSlop={8}
                >
                  <Ionicons
                    name={showPassword ? 'eye-off-outline' : 'eye-outline'}
                    size={18}
                    color={Colors.inkMuted}
                  />
                </Pressable>
              </View>
            </>
          ) : (
            <Text style={styles.resetHint}>
              系統將寄送一封重設密碼連結到您的信箱，點擊連結後即可設定新密碼。
            </Text>
          )}

          <Pressable
            style={({ pressed }) => [
              styles.primaryBtn,
              pressed && { opacity: 0.85 },
              loading && { opacity: 0.6 },
            ]}
            onPress={handleSubmitAuth}
            disabled={loading}
          >
            {loading ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <>
                <Ionicons
                  name={
                    authMode === 'reset'
                      ? 'mail-outline'
                      : authMode === 'login'
                        ? 'log-in-outline'
                        : 'person-add-outline'
                  }
                  size={16}
                  color="#FFFFFF"
                />
                <Text style={styles.primaryBtnText}>
                  {authMode === 'reset'
                    ? '寄送重設密碼信'
                    : authMode === 'login'
                      ? '登入並連線雲端'
                      : '註冊並連線雲端'}
                </Text>
              </>
            )}
          </Pressable>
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
  modeSwitch: {
    flexDirection: 'row',
    backgroundColor: Colors.surfaceMuted,
    borderRadius: 10,
    padding: 3,
    marginBottom: 12,
  },
  modeBtn: {
    flex: 1,
    paddingVertical: 7,
    borderRadius: 8,
    alignItems: 'center',
  },
  modeBtnActive: {
    backgroundColor: Colors.surface,
    ...Shadows.card,
  },
  modeBtnText: {
    fontSize: 13,
    fontWeight: '600',
    color: Colors.inkMuted,
  },
  modeBtnTextActive: {
    color: Colors.primary,
    fontWeight: '700',
  },
  resetHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  resetTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: Colors.ink,
  },
  resetHint: {
    fontSize: 12,
    color: Colors.inkMuted,
    marginBottom: 12,
    lineHeight: 18,
  },
  passwordLabelRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  linkText: {
    fontSize: 12,
    fontWeight: '700',
    color: Colors.primary,
    marginBottom: 6,
  },
  passwordWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Colors.background,
    borderRadius: 11,
    borderWidth: 1,
    borderColor: Colors.border,
    marginBottom: 12,
  },
  passwordInput: {
    flex: 1,
    paddingHorizontal: 12,
    paddingVertical: 11,
    fontSize: 15,
    color: Colors.ink,
  },
  eyeBtn: {
    paddingHorizontal: 12,
    paddingVertical: 10,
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
