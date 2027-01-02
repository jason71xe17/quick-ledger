import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  AppState,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { StatusBar } from 'expo-status-bar';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import * as Linking from 'expo-linking';
import {
  SafeAreaProvider,
  SafeAreaView,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';
import { DividendsTab } from './src/components/DividendsTab';
import {
  FeatureGuideModal,
  GuideActionTarget,
} from './src/components/FeatureGuideModal';
import { InstallPwaModal } from './src/components/InstallPwaModal';
import { QuickAddTab } from './src/components/QuickAddTab';
import { StatsTab } from './src/components/StatsTab';
import { SubscriptionsTab } from './src/components/SubscriptionsTab';
import { CATEGORY_MAP, getCategoryConfig } from './src/constants/categories';
import { initDatabase, upsertAutoTransaction } from './src/db/database';
import { supabase } from './src/lib/supabase';
import { Colors, Shadows, formatCurrency } from './src/theme';
import { TabKey } from './src/types';
import { classifyExpense } from './src/utils/classifier';
import {
  identifyAnalyticsUser,
  setAnalyticsUserId,
  trackEvent,
} from './src/utils/analytics';
import {
  fetchAutomationStatus,
  syncInboxTransactions,
  updateUserPassword,
} from './src/utils/cloudSync';
import { usePwaInstall } from './src/utils/usePwaInstall';
import { parseNotificationText } from './src/utils/notificationParser';
import { configureNotificationHandler } from './src/utils/notifications';
import { FontScaleProvider } from './src/utils/fontScale';

configureNotificationHandler();

if (Platform.OS === 'web' && typeof window !== 'undefined') {
  Alert.alert = (title, message, buttons) => {
    const fullText = message ? `${title}\n\n${message}` : String(title ?? '');
    if (buttons && buttons.length > 1) {
      const ok = window.confirm(fullText);
      if (ok) {
        const confirmBtn =
          buttons.find((b) => b.style === 'destructive') ??
          buttons.find((b) => b.style !== 'cancel') ??
          buttons[buttons.length - 1];
        confirmBtn?.onPress?.();
      } else {
        const cancelBtn = buttons.find((b) => b.style === 'cancel');
        cancelBtn?.onPress?.();
      }
    } else {
      window.alert(fullText);
      buttons?.[0]?.onPress?.();
    }
  };
}

const TABS: Array<{
  key: TabKey;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  activeIcon: keyof typeof Ionicons.glyphMap;
}> = [
  { key: 'quick', label: '秒記', icon: 'flash-outline', activeIcon: 'flash' },
  {
    key: 'subscriptions',
    label: '固定計畫',
    icon: 'repeat-outline',
    activeIcon: 'repeat',
  },
  {
    key: 'dividends',
    label: '股息',
    icon: 'trending-up-outline',
    activeIcon: 'trending-up',
  },
  {
    key: 'stats',
    label: '報表',
    icon: 'bar-chart-outline',
    activeIcon: 'bar-chart',
  },
];

function parseShortcutAmount(raw: unknown): number | null {
  if (raw == null) return null;
  const text = String(raw).replace(/[NT$＄,\s元]/gi, '');
  const match = text.match(/\d+(\.\d+)?/);
  if (!match) return null;
  const val = Math.round(Number(match[0]));
  return Number.isFinite(val) && val > 0 ? val : null;
}

function MainApp() {
  const insets = useSafeAreaInsets();
  const [ready, setReady] = useState(false);
  const [initError, setInitError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<TabKey>('quick');
  const [dataVersion, setDataVersion] = useState(0);
  const [autoBanner, setAutoBanner] = useState<string | null>(null);

  // 新手 / 重點功能導覽彈窗 & 加入主畫面引導
  const [guideVisible, setGuideVisible] = useState(false);
  const [installModalVisible, setInstallModalVisible] = useState(false);
  const [isCloudSignedIn, setIsCloudSignedIn] = useState(false);
  const [automationActiveCount, setAutomationActiveCount] = useState(0);
  const [openImportTrigger, setOpenImportTrigger] = useState(0);

  const refreshAutomationCount = useCallback(async () => {
    try {
      const status = await fetchAutomationStatus();
      setAutomationActiveCount(status.activeCount);
    } catch {
      // ignore
    }
  }, []);
  const [openCloudTrigger, setOpenCloudTrigger] = useState(0);
  const pwaInstall = usePwaInstall();

  const handlePressInstallPwa = useCallback(async () => {
    const result = await pwaInstall.triggerInstall();
    if (result === 'show_guide') {
      setGuideVisible(false);
      setInstallModalVisible(true);
    } else if (result === 'installed') {
      setGuideVisible(false);
      setAutoBanner('🎉 已成功加入手機主畫面！');
      if (bannerTimerRef.current) clearTimeout(bannerTimerRef.current);
      bannerTimerRef.current = setTimeout(() => setAutoBanner(null), 3500);
    }
  }, [pwaInstall]);

  const markGuideSeen = useCallback(() => {
    try {
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        window.localStorage.setItem('ql_seen_feature_guide_v1', '1');
      } else {
        void AsyncStorage.setItem('ql_seen_feature_guide_v1', '1');
      }
    } catch {
      // ignore
    }
  }, []);

  const handleCloseGuide = useCallback(() => {
    setGuideVisible(false);
    markGuideSeen();
  }, [markGuideSeen]);

  const handleGuideNavigate = useCallback(
    (target: GuideActionTarget) => {
      setGuideVisible(false);
      markGuideSeen();
      if (target === 'quick') {
        setActiveTab('quick');
      } else if (target === 'subscriptions') {
        setActiveTab('subscriptions');
      } else if (target === 'dividends') {
        setActiveTab('dividends');
      } else if (target === 'siri') {
        setActiveTab('stats');
        setOpenImportTrigger((n) => n + 1);
      } else if (target === 'cloud') {
        setActiveTab('quick');
        setOpenCloudTrigger((n) => n + 1);
      }
    },
    [markGuideSeen]
  );

  // 首次開啟 App 時自動顯示一次「重點功能導覽」
  useEffect(() => {
    if (!ready) return;
    let mounted = true;
    const checkFirstVisit = async () => {
      try {
        const seen =
          Platform.OS === 'web' && typeof window !== 'undefined'
            ? window.localStorage.getItem('ql_seen_feature_guide_v1')
            : await AsyncStorage.getItem('ql_seen_feature_guide_v1');
        if (mounted && !seen) {
          setGuideVisible(true);
        }
      } catch {
        // ignore
      }
    };
    void checkFirstVisit();
    return () => {
      mounted = false;
    };
  }, [ready]);

  // Supabase 忘記密碼重設彈窗（點擊重設密碼信連結回來後自動觸發）
  const [recoveryOpen, setRecoveryOpen] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNewPw, setShowNewPw] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);

  const lastHandledRef = useRef<{ url: string; ts: number }>({ url: '', ts: 0 });
  const bannerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inboxSyncingRef = useRef(false);

  const runInboxSync = useCallback(async () => {
    if (inboxSyncingRef.current) return;
    inboxSyncingRef.current = true;
    try {
      const { synced, merged } = await syncInboxTransactions();
      if (synced > 0 || merged > 0) {
        setDataVersion((v) => v + 1);
        const msg =
          synced > 0
            ? `⚡ 已自動同步 ${synced} 筆背景靜默入帳！`
            : `🔗 已合併 ${merged} 筆背景重複通知！`;
        setAutoBanner(msg);
        if (bannerTimerRef.current) clearTimeout(bannerTimerRef.current);
        bannerTimerRef.current = setTimeout(() => {
          setAutoBanner(null);
        }, 3500);
      }
    } catch {
      // 離線時靜默略過
    } finally {
      inboxSyncingRef.current = false;
    }
  }, []);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      const uid = data.session?.user?.id ?? null;
      setIsCloudSignedIn(Boolean(uid));
      if (uid) {
        identifyAnalyticsUser(uid);
        void refreshAutomationCount();
      }
    });
    const { data: listener } = supabase.auth.onAuthStateChange(
      (event, session) => {
        const uid = session?.user?.id ?? null;
        setIsCloudSignedIn(Boolean(uid));
        if (uid) {
          identifyAnalyticsUser(uid);
          void refreshAutomationCount();
          if (event === 'SIGNED_IN') {
            void runInboxSync();
          }
        } else {
          setAnalyticsUserId(null);
          setAutomationActiveCount(0);
        }
        if (event === 'PASSWORD_RECOVERY') {
          setRecoveryOpen(true);
        }
      }
    );
    return () => {
      listener.subscription.unsubscribe();
    };
  }, [runInboxSync, refreshAutomationCount]);

  useEffect(() => {
    if (guideVisible && isCloudSignedIn) {
      void refreshAutomationCount();
    }
  }, [guideVisible, isCloudSignedIn, refreshAutomationCount]);

  // App 啟動與切回前景時，自動同步雲端「背景靜默入帳」收件匣
  useEffect(() => {
    if (!ready) return;
    void runInboxSync();

    const appStateSub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void runInboxSync();
      }
    });

    const handleVisibility = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        void runInboxSync();
      }
    };
    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibility);
    }

    return () => {
      appStateSub.remove();
      if (Platform.OS === 'web' && typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibility);
      }
    };
  }, [ready, runInboxSync]);

  const handleConfirmNewPassword = async () => {
    if (newPassword.length < 6) {
      Alert.alert('密碼太短', '新密碼至少需要 6 個字元。');
      return;
    }
    if (newPassword !== confirmPassword) {
      Alert.alert('密碼不一致', '兩次輸入的新密碼不同，請重新確認。');
      return;
    }
    setSavingPassword(true);
    try {
      await updateUserPassword(newPassword);
      setRecoveryOpen(false);
      setNewPassword('');
      setConfirmPassword('');
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        window.history.replaceState({}, document.title, window.location.pathname);
      }
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      Alert.alert('密碼已更新', '新密碼設定完成，您現在已登入雲端帳號！');
    } catch (err) {
      Alert.alert('更新失敗', String(err instanceof Error ? err.message : err));
    } finally {
      setSavingPassword(false);
    }
  };

  const showAutoBanner = useCallback((msg: string) => {
    setAutoBanner(msg);
    if (bannerTimerRef.current) clearTimeout(bannerTimerRef.current);
    bannerTimerRef.current = setTimeout(() => {
      setAutoBanner(null);
    }, 3500);
  }, []);

  const handleDataChanged = useCallback(() => {
    setDataVersion((v) => v + 1);
  }, []);

  /**
   * 處理外部 Deep Link（支援兩種模式，皆自動走 SQL 10 分鐘時間窗防重複合併）：
   * 1. Apple Pay 捷徑：/add?amount=371&merchant=Uber%20Eats&source=apple_pay
   * 2. 簡訊 / Email 捷徑：/parse?source=sms&text=刷卡金額<新臺幣 TWD>371元...
   */
  const handleIncomingUrl = useCallback(
    async (url: string | null) => {
      if (!url) return;
      const now = Date.now();
      if (
        lastHandledRef.current.url === url &&
        now - lastHandledRef.current.ts < 3500
      ) {
        return;
      }

      const parsed = Linking.parse(url);
      const normalizedPath = (parsed.path ?? '').replace(/^\/+/, '').toLowerCase();
      const params = parsed.queryParams ?? {};

      if (normalizedPath === 'add') {
        const amount = parseShortcutAmount(params.amount);
        if (!amount) return;

        lastHandledRef.current = { url, ts: now };

        const merchant = String(params.merchant ?? params.note ?? '').trim();
        const rawCategory = String(params.category ?? '').trim();
        const source = String(params.source ?? 'apple_pay').trim() || 'apple_pay';
        const category =
          rawCategory && CATEGORY_MAP[rawCategory]
            ? rawCategory
            : classifyExpense(merchant);

        const note = merchant || 'Apple Pay 自動記帳';
        const res = await upsertAutoTransaction({
          amount,
          category,
          note,
          source,
        });
        await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        trackEvent('auto_import_tx', { source, status: res.status });
        handleDataChanged();

        const catLabel = getCategoryConfig(res.category).label;
        if (res.status === 'merged') {
          showAutoBanner(
            `🔗 已智慧合併重複通知：${res.note}（${catLabel} ${formatCurrency(amount)} · ${res.source}）`
          );
        } else {
          showAutoBanner(
            `⚡ 自動入帳：${res.note}（${catLabel} ${formatCurrency(amount)}）`
          );
        }
        if (Platform.OS === 'web' && typeof window !== 'undefined') {
          window.history.replaceState({}, '', '/');
        }
        return;
      }

      if (normalizedPath === 'parse') {
        const rawText = String(params.text ?? params.body ?? '').trim();
        if (!rawText) return;

        const extracted = parseNotificationText(rawText);
        if (!extracted) {
          showAutoBanner('⚠️ 無法從通知文字中解析出消費金額');
          return;
        }

        lastHandledRef.current = { url, ts: now };
        const source = String(params.source ?? 'sms').trim() || 'sms';
        const res = await upsertAutoTransaction({
          amount: extracted.amount,
          category: extracted.category,
          note: extracted.note,
          source,
          createdAt: extracted.createdAt,
        });
        await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        trackEvent('auto_import_tx', { source, status: res.status });
        handleDataChanged();

        const catLabel = getCategoryConfig(res.category).label;
        if (res.status === 'merged') {
          showAutoBanner(
            `🔗 已智慧合併重複通知：${res.note}（${catLabel} ${formatCurrency(extracted.amount)} · ${res.source}）`
          );
        } else {
          showAutoBanner(
            `📩 通知解析入帳：${res.note}（${catLabel} ${formatCurrency(extracted.amount)}）`
          );
        }
        if (Platform.OS === 'web' && typeof window !== 'undefined') {
          window.history.replaceState({}, '', '/');
        }
      }
    },
    [handleDataChanged, showAutoBanner]
  );

  useEffect(() => {
    let mounted = true;
    initDatabase()
      .then(() => {
        if (mounted) {
          setReady(true);
          const isStandalone =
            Platform.OS === 'web' &&
            typeof window !== 'undefined' &&
            (window.matchMedia?.('(display-mode: standalone)').matches ||
              Boolean((window.navigator as { standalone?: boolean }).standalone));
          trackEvent('app_open', { is_pwa: isStandalone });
        }
      })
      .catch((err) => {
        if (mounted) setInitError(String(err));
      });
    return () => {
      mounted = false;
    };
  }, []);

  // 資料庫就緒後開始監聽 Deep Link（包含冷啟動與背景喚醒）
  useEffect(() => {
    if (!ready) return;

    Linking.getInitialURL().then((initialUrl) => {
      handleIncomingUrl(initialUrl);
    });

    const sub = Linking.addEventListener('url', (event) => {
      handleIncomingUrl(event.url);
    });

    return () => {
      sub.remove();
    };
  }, [ready, handleIncomingUrl]);

  const handleTabPress = (key: TabKey) => {
    if (key !== activeTab) {
      Haptics.selectionAsync();
      setActiveTab(key);
      trackEvent('tab_switch', { tab: key });
    }
  };

  if (initError) {
    return (
      <SafeAreaView style={styles.center}>
        <Text style={styles.errorTitle}>SQLite 初始化失敗</Text>
        <Text style={styles.errorDetail}>{initError}</Text>
      </SafeAreaView>
    );
  }

  if (!ready) {
    return (
      <SafeAreaView style={styles.center}>
        <ActivityIndicator size="large" color={Colors.primary} />
        <Text style={styles.loadingText}>正在開啟本機 SQLite 資料庫…</Text>
      </SafeAreaView>
    );
  }

  return (
    <View style={Platform.OS === 'web' ? styles.webOuter : styles.root}>
      <View
        style={[
          styles.root,
          Platform.OS === 'web' && styles.webFrame,
          { paddingTop: insets.top },
        ]}
      >
        <StatusBar style="dark" />

      {/* Apple Pay / Deep Link Instant Banner */}
      {autoBanner ? (
        <Pressable
          style={styles.autoBanner}
          onPress={() => {
            setAutoBanner(null);
            setActiveTab('quick');
          }}
        >
          <Ionicons name="checkmark-circle" size={18} color="#5EEAD4" />
          <Text style={styles.autoBannerText} numberOfLines={2}>
            {autoBanner}
          </Text>
        </Pressable>
      ) : null}

      {/* Main Content */}
      <View style={styles.body}>
        {activeTab === 'quick' ? (
          <QuickAddTab
            dataVersion={dataVersion}
            onDataChanged={handleDataChanged}
            onOpenGuide={() => setGuideVisible(true)}
            openCloudTrigger={openCloudTrigger}
            showInstallBanner={
              pwaInstall.canShowInstall && !pwaInstall.bannerDismissed
            }
            onPressInstallPwa={handlePressInstallPwa}
            onDismissInstallBanner={pwaInstall.dismissBanner}
          />
        ) : activeTab === 'subscriptions' ? (
          <SubscriptionsTab
            dataVersion={dataVersion}
            onDataChanged={handleDataChanged}
          />
        ) : activeTab === 'dividends' ? (
          <DividendsTab
            dataVersion={dataVersion}
            onDataChanged={handleDataChanged}
          />
        ) : (
          <StatsTab
            dataVersion={dataVersion}
            onDataChanged={handleDataChanged}
            onSimulateDeepLink={handleIncomingUrl}
            onOpenGuide={() => setGuideVisible(true)}
            openImportTrigger={openImportTrigger}
          />
        )}
      </View>

      {/* Bottom Tab Bar (enlarged touch target + iPhone Home Indicator safe) */}
      <View
        style={[
          styles.tabBar,
          {
            paddingBottom:
              Platform.OS === 'web' ? 22 : Math.max(insets.bottom, 12),
          },
        ]}
      >
        {TABS.map((tab) => {
          const isActive = activeTab === tab.key;
          return (
            <Pressable
              key={tab.key}
              style={styles.tabItem}
              onPress={() => handleTabPress(tab.key)}
            >
              <View
                style={[
                  styles.tabIconPill,
                  isActive && styles.tabIconPillActive,
                ]}
              >
                <Ionicons
                  name={isActive ? tab.activeIcon : tab.icon}
                  size={23}
                  color={isActive ? Colors.primary : Colors.inkMuted}
                />
              </View>
              <Text
                style={[
                  styles.tabLabel,
                  isActive && styles.tabLabelActive,
                ]}
              >
                {tab.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
      </View>

      {/* 重點功能導覽彈窗 */}
      <FeatureGuideModal
        visible={guideVisible}
        onClose={handleCloseGuide}
        onNavigateTarget={handleGuideNavigate}
        canShowInstall={pwaInstall.canShowInstall}
        isSignedIn={isCloudSignedIn}
        automationActiveCount={automationActiveCount}
        onPressInstallPwa={handlePressInstallPwa}
      />

      {/* 加入主畫面教學彈窗（iOS Safari / 未支援原生安裝彈窗時） */}
      <InstallPwaModal
        visible={installModalVisible}
        isIOS={pwaInstall.isIOS}
        isInAppBrowser={pwaInstall.isInAppBrowser}
        onClose={() => setInstallModalVisible(false)}
      />

      {/* 忘記密碼：重設新密碼彈窗 */}
      <Modal
        visible={recoveryOpen}
        animationType="fade"
        transparent
        onRequestClose={() => setRecoveryOpen(false)}
      >
        <View style={styles.recoveryOverlay}>
          <View style={styles.recoveryCard}>
            <View style={styles.recoveryHeader}>
              <Text style={styles.recoveryTitle}>設定新密碼</Text>
              <Pressable onPress={() => setRecoveryOpen(false)} hitSlop={8}>
                <Ionicons name="close" size={22} color={Colors.inkSecondary} />
              </Pressable>
            </View>
            <Text style={styles.recoverySubtitle}>
              驗證成功！請輸入您的新密碼（至少 6 碼）。
            </Text>

            <View style={styles.recoveryInputWrap}>
              <TextInput
                style={styles.recoveryInput}
                value={newPassword}
                onChangeText={setNewPassword}
                placeholder="輸入新密碼"
                placeholderTextColor={Colors.inkMuted}
                secureTextEntry={!showNewPw}
                autoCapitalize="none"
                autoCorrect={false}
              />
              <Pressable
                style={styles.recoveryEye}
                onPress={() => setShowNewPw((v) => !v)}
                hitSlop={8}
              >
                <Ionicons
                  name={showNewPw ? 'eye-off-outline' : 'eye-outline'}
                  size={18}
                  color={Colors.inkMuted}
                />
              </Pressable>
            </View>

            <View style={styles.recoveryInputWrap}>
              <TextInput
                style={styles.recoveryInput}
                value={confirmPassword}
                onChangeText={setConfirmPassword}
                placeholder="再次輸入新密碼"
                placeholderTextColor={Colors.inkMuted}
                secureTextEntry={!showNewPw}
                autoCapitalize="none"
                autoCorrect={false}
              />
            </View>

            <Pressable
              style={({ pressed }) => [
                styles.recoveryBtn,
                pressed && { opacity: 0.85 },
                savingPassword && { opacity: 0.6 },
              ]}
              onPress={handleConfirmNewPassword}
              disabled={savingPassword}
            >
              {savingPassword ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Text style={styles.recoveryBtnText}>儲存新密碼</Text>
              )}
            </Pressable>
          </View>
        </View>
      </Modal>
    </View>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <FontScaleProvider>
        <MainApp />
      </FontScaleProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  webOuter: {
    flex: 1,
    minHeight: 0,
    overflow: 'hidden',
    backgroundColor: '#E2E8F0',
    alignItems: 'center',
  },
  webFrame: {
    width: '100%',
    maxWidth: 480,
    minHeight: 0,
    overflow: 'hidden',
  },
  root: {
    flex: 1,
    minHeight: 0,
    backgroundColor: Colors.background,
  },
  body: {
    flex: 1,
    minHeight: 0,
    overflow: 'hidden',
  },
  center: {
    flex: 1,
    backgroundColor: Colors.background,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  loadingText: {
    marginTop: 12,
    fontSize: 14,
    color: Colors.inkSecondary,
  },
  errorTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: Colors.danger,
    marginBottom: 8,
  },
  errorDetail: {
    fontSize: 13,
    color: Colors.inkSecondary,
    textAlign: 'center',
  },
  autoBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: 16,
    marginTop: 8,
    marginBottom: 4,
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderRadius: 14,
    backgroundColor: Colors.cardDark,
    ...Shadows.floating,
  },
  autoBannerText: {
    flex: 1,
    color: '#F8FAFC',
    fontSize: 13,
    fontWeight: '700',
  },
  tabBar: {
    flexDirection: 'row',
    backgroundColor: Colors.surface,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: Colors.border,
    paddingTop: 10,
  },
  tabItem: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 54,
    gap: 4,
  },
  tabIconPill: {
    paddingHorizontal: 18,
    paddingVertical: 5,
    borderRadius: 999,
  },
  tabIconPillActive: {
    backgroundColor: Colors.primaryLight,
  },
  tabLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: Colors.inkMuted,
  },
  tabLabelActive: {
    color: Colors.primary,
    fontWeight: '700',
  },
  recoveryOverlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
  },
  recoveryCard: {
    width: '100%',
    maxWidth: 380,
    backgroundColor: Colors.surface,
    borderRadius: 20,
    padding: 20,
    ...Shadows.floating,
  },
  recoveryHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  recoveryTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: Colors.ink,
  },
  recoverySubtitle: {
    fontSize: 13,
    color: Colors.inkSecondary,
    marginBottom: 14,
  },
  recoveryInputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Colors.background,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: Colors.border,
    marginBottom: 10,
  },
  recoveryInput: {
    flex: 1,
    paddingHorizontal: 12,
    paddingVertical: 11,
    fontSize: 15,
    color: Colors.ink,
  },
  recoveryEye: {
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  recoveryBtn: {
    marginTop: 4,
    backgroundColor: Colors.primary,
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  recoveryBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
});
