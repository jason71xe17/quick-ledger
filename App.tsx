import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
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
import { QuickAddTab } from './src/components/QuickAddTab';
import { StatsTab } from './src/components/StatsTab';
import { SubscriptionsTab } from './src/components/SubscriptionsTab';
import { CATEGORY_MAP, getCategoryConfig } from './src/constants/categories';
import { initDatabase, upsertAutoTransaction } from './src/db/database';
import { Colors, Shadows, formatCurrency } from './src/theme';
import { TabKey } from './src/types';
import { classifyExpense } from './src/utils/classifier';
import { parseNotificationText } from './src/utils/notificationParser';
import { configureNotificationHandler } from './src/utils/notifications';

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

  const lastHandledRef = useRef<{ url: string; ts: number }>({ url: '', ts: 0 });
  const bannerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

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
        if (mounted) setReady(true);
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
    </View>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <MainApp />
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
});
