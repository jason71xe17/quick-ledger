import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';
import * as Haptics from 'expo-haptics';
import * as Linking from 'expo-linking';
import { getCategoryConfig } from '../constants/categories';
import { importTransactionsBatch } from '../db/database';
import { supabase } from '../lib/supabase';
import { Colors, Shadows, formatCurrency } from '../theme';
import { ImportResult } from '../types';
import {
  SILENT_CAPTURE_ENDPOINT,
  getOrCreateWebhookToken,
  rotateWebhookToken,
  syncInboxTransactions,
  testSilentCapture,
} from '../utils/cloudSync';
import { buildSampleCarrierCsv, parseCarrierCsv } from '../utils/csvImporter';

interface ImportTabProps {
  onDataChanged: () => void;
  onSimulateDeepLink: (url: string) => Promise<void>;
}

const SIRI_SHORTCUT_ICLOUD_URL =
  'https://www.icloud.com/shortcuts/479440b99cc74c18a227df62348a0f48';
const BANK_EMAIL_SHORTCUT_ICLOUD_URL =
  'https://www.icloud.com/shortcuts/b44925c49b374373a98de2ebb8747f8f';

function detectDefaultIosLang(): 'zh' | 'en' {
  try {
    if (Platform.OS === 'web' && typeof navigator !== 'undefined') {
      const lang = (navigator.languages?.[0] || navigator.language || '').toLowerCase();
      return lang.startsWith('zh') ? 'zh' : 'en';
    }
    const locale = Intl.DateTimeFormat().resolvedOptions().locale.toLowerCase();
    return locale.startsWith('zh') ? 'zh' : 'en';
  } catch {
    return 'zh';
  }
}

const SAMPLE_APPLE_PAY_EVENTS = [
  { merchant: '星巴克 STARBUCKS', amount: 145 },
  { merchant: '統一超商 7-ELEVEN', amount: 89 },
  { merchant: '台灣中油', amount: 850 },
  { merchant: '全聯福利中心', amount: 342 },
  { merchant: 'Uber Eats', amount: 265 },
];

const KEYWORD_HIGHLIGHTS = [
  { key: 'drink', examples: '星巴克、路易莎、50嵐、迷客夏、得正' },
  { key: 'food', examples: '7-ELEVEN、全家、麥當勞、Uber Eats、便當' },
  { key: 'transport', examples: '中油、高鐵、捷運、Uber、停車場、eTag' },
  { key: 'daily', examples: '全聯、家樂福、好市多、屈臣氏、康是美' },
  { key: 'shopping', examples: '蝦皮、momo、PChome、UNIQLO、誠品' },
  { key: 'subscription', examples: 'Apple.com/Bill、Netflix、Spotify、ChatGPT' },
];

export const ImportTab: React.FC<ImportTabProps> = ({
  onDataChanged,
  onSimulateDeepLink,
}) => {
  const [importing, setImporting] = useState(false);
  const [copiedNotice, setCopiedNotice] = useState(false);
  const [copiedParseNotice, setCopiedParseNotice] = useState(false);
  const [lastResult, setLastResult] = useState<ImportResult | null>(null);
  const [sampleIndex, setSampleIndex] = useState(0);
  const [rawNotifText, setRawNotifText] = useState('');
  const [showShortcutGuide, setShowShortcutGuide] = useState(false);

  // 零彈窗背景靜默入帳（Supabase Edge Function）
  const [signedInEmail, setSignedInEmail] = useState<string | null>(null);
  const [webhookToken, setWebhookToken] = useState<string | null>(null);
  const [loadingToken, setLoadingToken] = useState(false);
  const [testingSilent, setTestingSilent] = useState(false);
  const [copiedSilentKind, setCopiedSilentKind] = useState<string | null>(null);
  const [showSilentGuide, setShowSilentGuide] = useState(false);
  const [iosLang, setIosLang] = useState<'zh' | 'en'>(detectDefaultIosLang);

  useEffect(() => {
    let mounted = true;
    const loadTokenIfSignedIn = async () => {
      const { data } = await supabase.auth.getSession();
      const email = data.session?.user?.email ?? null;
      if (!mounted) return;
      setSignedInEmail(email);
      if (email) {
        setLoadingToken(true);
        try {
          const tok = await getOrCreateWebhookToken();
          if (mounted) setWebhookToken(tok);
        } catch {
          // ignore
        } finally {
          if (mounted) setLoadingToken(false);
        }
      } else {
        setWebhookToken(null);
      }
    };
    void loadTokenIfSignedIn();
    const { data: listener } = supabase.auth.onAuthStateChange(() => {
      void loadTokenIfSignedIn();
    });
    return () => {
      mounted = false;
      listener.subscription.unsubscribe();
    };
  }, []);

  const handleCopySilentUrl = async (kind: 'apple_pay' | 'email' | 'voice') => {
    if (!webhookToken) return;
    let textToCopy = '';
    if (kind === 'apple_pay') {
      textToCopy = `${SILENT_CAPTURE_ENDPOINT}?token=${webhookToken}&source=apple_pay&format=text`;
    } else if (kind === 'email') {
      textToCopy = `${SILENT_CAPTURE_ENDPOINT}?token=${webhookToken}&source=email&format=text`;
    } else {
      textToCopy = `${SILENT_CAPTURE_ENDPOINT}?token=${webhookToken}&source=siri&format=text`;
    }
    await Clipboard.setStringAsync(textToCopy);
    await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    setCopiedSilentKind(kind);
    setTimeout(() => setCopiedSilentKind(null), 2000);
  };

  const handleInstallSiriShortcut = async () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    try {
      await Linking.openURL(SIRI_SHORTCUT_ICLOUD_URL);
    } catch {
      Alert.alert(
        '無法自動開啟捷徑',
        `請手動用 Safari 開啟安裝連結：\n${SIRI_SHORTCUT_ICLOUD_URL}`
      );
    }
  };

  const handleInstallBankEmailShortcut = async () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    try {
      await Linking.openURL(BANK_EMAIL_SHORTCUT_ICLOUD_URL);
    } catch {
      Alert.alert(
        '無法自動開啟捷徑',
        `請手動用 Safari 開啟安裝連結：\n${BANK_EMAIL_SHORTCUT_ICLOUD_URL}`
      );
    }
  };

  const handleTestSilentBackground = async () => {
    if (!webhookToken) return;
    setTestingSilent(true);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    try {
      const res = await testSilentCapture(webhookToken, '牛肉麵 180');
      await syncInboxTransactions();
      onDataChanged();
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      Alert.alert(
        '背景靜默入帳測試成功！',
        `${res.message}\n\n已自動同步回你的本機帳本，切換回首頁就能看到這筆「牛肉麵 NT$180」喔！`
      );
    } catch (err) {
      Alert.alert('測試失敗', String(err instanceof Error ? err.message : err));
    } finally {
      setTestingSilent(false);
    }
  };

  const handleRotateWebhookToken = () => {
    Alert.alert(
      '重新產生背景入帳金鑰？',
      '重設後原本設定在 iPhone 捷徑裡的舊網址會立即失效，需要重新貼上新網址。',
      [
        { text: '取消', style: 'cancel' },
        {
          text: '確定重設',
          style: 'destructive',
          onPress: async () => {
            setLoadingToken(true);
            try {
              const tok = await rotateWebhookToken();
              setWebhookToken(tok);
              Alert.alert('金鑰已更新', '請重新複製網址更新到你的 iPhone 捷徑。');
            } catch (err) {
              Alert.alert('更新失敗', String(err instanceof Error ? err.message : err));
            } finally {
              setLoadingToken(false);
            }
          },
        },
      ]
    );
  };

  // 依據目前執行環境自動產生對應網址（Expo Go 為 exp://.../--/add，獨立 App 為 quickledger://add）
  const baseAddUrl = useMemo(() => Linking.createURL('add'), []);
  const baseParseUrl = useMemo(() => Linking.createURL('parse'), []);
  const shortcutTemplateUrl = `${baseAddUrl}?amount=金額&merchant=商家`;
  const parseShortcutTemplateUrl = `${baseParseUrl}?source=sms&text=編碼後簡訊或信件`;

  const handleCopyParseUrl = async () => {
    await Clipboard.setStringAsync(`${baseParseUrl}?source=sms&text=`);
    await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    setCopiedParseNotice(true);
    setTimeout(() => setCopiedParseNotice(false), 2000);
  };

  const handleParsePastedText = async () => {
    const trimmed = rawNotifText.trim();
    if (!trimmed) {
      Alert.alert('請先貼上文字', '可貼上銀行刷卡簡訊、滙豐通知信或 Uber Eats 收據文字。');
      return;
    }
    const url = Linking.createURL('parse', {
      queryParams: { source: 'email', text: trimmed },
    });
    await onSimulateDeepLink(url);
    setRawNotifText('');
  };

  const handleTestHsbcEmail = async () => {
    const sample =
      '客戶，您好：無限卡末四碼8888，於2026/12/27 刷卡金額<新臺幣 TWD>371元。實際請以帳單為準。滙豐(台灣)信用卡';
    const url = Linking.createURL('parse', {
      queryParams: { source: 'email', text: sample },
    });
    await onSimulateDeepLink(url);
  };

  const handleTestUberEatsMerge = async () => {
    const url = Linking.createURL('add', {
      queryParams: {
        amount: '371',
        merchant: 'Uber Eats',
        source: 'apple_pay',
      },
    });
    await onSimulateDeepLink(url);
  };

  const handleCopyUrl = async () => {
    await Clipboard.setStringAsync(`${baseAddUrl}?amount=`);
    await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    setCopiedNotice(true);
    setTimeout(() => setCopiedNotice(false), 2000);
  };

  const handleOpenShortcutsApp = async () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    try {
      const canOpen = await Linking.canOpenURL('shortcuts://');
      if (canOpen) {
        await Linking.openURL('shortcuts://');
      } else {
        Alert.alert('找不到捷徑 App', '請先確認 iPhone 已安裝 Apple 內建的 Shortcuts（捷徑）App。');
      }
    } catch {
      Alert.alert('無法開啟捷徑', '請手動從主畫面打開 Shortcuts App。');
    }
  };

  const handleSimulateApplePay = async () => {
    const sample = SAMPLE_APPLE_PAY_EVENTS[sampleIndex % SAMPLE_APPLE_PAY_EVENTS.length];
    setSampleIndex((i) => i + 1);
    const url = Linking.createURL('add', {
      queryParams: {
        amount: String(sample.amount),
        merchant: sample.merchant,
      },
    });
    await onSimulateDeepLink(url);
  };

  const runCsvImport = async (rawCsvText: string, sourceLabel: string) => {
    setImporting(true);
    try {
      const { records, skippedRows } = parseCarrierCsv(rawCsvText);
      if (records.length === 0) {
        Alert.alert(
          '找不到可匯入的消費紀錄',
          '請確認 CSV 包含「金額 / 總計」欄位，且為 UTF-8 編碼的檔案。'
        );
        return;
      }

      const { inserted, duplicates } = await importTransactionsBatch(records);
      const result: ImportResult = {
        inserted,
        duplicates,
        skipped: skippedRows,
      };
      setLastResult(result);
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      onDataChanged();

      Alert.alert(
        `${sourceLabel}完成`,
        `成功匯入：${inserted} 筆\n自動略過重複：${duplicates} 筆${
          skippedRows > 0 ? `\n略過作廢/無效列：${skippedRows} 筆` : ''
        }`
      );
    } catch (err) {
      Alert.alert('匯入失敗', String(err));
    } finally {
      setImporting(false);
    }
  };

  const handlePickCsvFile = async () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    try {
      const picked = await DocumentPicker.getDocumentAsync({
        type: [
          'text/csv',
          'text/comma-separated-values',
          'public.comma-separated-values-text',
          'text/plain',
          '*/*',
        ],
        copyToCacheDirectory: true,
        multiple: false,
      });

      if (picked.canceled || !picked.assets || picked.assets.length === 0) {
        return;
      }

      const asset = picked.assets[0];
      let rawText = '';
      if (Platform.OS === 'web') {
        if (asset.file) {
          rawText = await asset.file.text();
        } else {
          const resp = await fetch(asset.uri);
          rawText = await resp.text();
        }
      } else {
        const file = new File(asset.uri);
        rawText = await file.text();
      }
      await runCsvImport(rawText, asset.name || 'CSV 匯入');
    } catch (err) {
      Alert.alert('讀取檔案失敗', String(err));
    }
  };

  const handleTestSampleCsv = async () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    const sampleCsv = buildSampleCarrierCsv();
    await runCsvImport(sampleCsv, '範例載具 CSV 測試');
  };

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}
    >
      {/* Card 0: Silent Background Cloud Capture (Zero Safari Popup!) */}
      <View style={styles.silentCard}>
        <View style={styles.silentBadgeRow}>
          <View style={styles.silentBadge}>
            <Ionicons name="flash" size={12} color="#0F172A" />
            <Text style={styles.silentBadgeText}>零彈窗推薦</Text>
          </View>
          {webhookToken ? (
            <Pressable onPress={handleRotateWebhookToken} hitSlop={8}>
              <Text style={styles.rotateText}>重設金鑰</Text>
            </Pressable>
          ) : null}
        </View>

        <Text style={styles.silentTitle}>背景靜默入帳（不跳 Safari！）</Text>
        <Text style={styles.silentSubtitle}>
          用 iPhone {iosLang === 'zh' ? '「捷徑」' : 'Shortcuts'} 在背景偷偷送出，Apple Pay 嗶卡、銀行信、甚至 iPhone 15 Pro 側邊動作按鈕語音記帳都完全不打斷畫面，下次開 App 自動匯入！
        </Text>

        {/* iOS System Language Toggle (Auto-detected + 1-tap switch) */}
        <View style={styles.langSwitchRow}>
          <Text style={styles.langSwitchLabel}>你的手機介面語系：</Text>
          <View style={styles.langSwitchPills}>
            <Pressable
              style={[
                styles.langPill,
                iosLang === 'zh' && styles.langPillActive,
              ]}
              onPress={() => {
                Haptics.selectionAsync();
                setIosLang('zh');
              }}
            >
              <Text
                style={[
                  styles.langPillText,
                  iosLang === 'zh' && styles.langPillTextActive,
                ]}
              >
                中文 iOS
              </Text>
            </Pressable>
            <Pressable
              style={[
                styles.langPill,
                iosLang === 'en' && styles.langPillActive,
              ]}
              onPress={() => {
                Haptics.selectionAsync();
                setIosLang('en');
              }}
            >
              <Text
                style={[
                  styles.langPillText,
                  iosLang === 'en' && styles.langPillTextActive,
                ]}
              >
                English iOS
              </Text>
            </Pressable>
          </View>
        </View>

        {!signedInEmail ? (
          <View style={styles.silentLoginNotice}>
            <Ionicons name="lock-closed-outline" size={16} color="#FDE68A" />
            <Text style={styles.silentLoginNoticeText}>
              請先到首頁右上角點「登入同步」登入雲端帳號，即可自動產生你的專屬靜默入帳網址。
            </Text>
          </View>
        ) : loadingToken ? (
          <View style={styles.silentLoadingRow}>
            <ActivityIndicator size="small" color="#5EEAD4" />
            <Text style={styles.silentLoadingText}>正在載入專屬金鑰...</Text>
          </View>
        ) : webhookToken ? (
          <>
            {/* 5-Second One-Tap Siri Shortcut Installer */}
            <View style={styles.siriBox}>
              <View style={styles.siriHeaderRow}>
                <Ionicons name="mic" size={16} color="#5EEAD4" />
                <Text style={styles.siriBoxTitle}>
                  「嘿 Siri，秒記」5 秒一鍵安裝（免拉積木！）
                </Text>
              </View>
              <Text style={styles.siriBoxSub}>
                只要先複製你的專屬網址，再點安裝並貼上即可直接呼叫 Siri 語音記帳（也可綁定 iPhone 15 Pro 側邊動作按鈕）。
              </Text>
              <View style={styles.siriBtnStack}>
                <Pressable
                  style={({ pressed }) => [
                    styles.silentCopyBtn,
                    pressed && { opacity: 0.85 },
                  ]}
                  onPress={() => handleCopySilentUrl('voice')}
                >
                  <Ionicons
                    name={
                      copiedSilentKind === 'voice'
                        ? 'checkmark-circle'
                        : 'copy-outline'
                    }
                    size={15}
                    color="#0F172A"
                  />
                  <Text style={styles.silentCopyBtnText}>
                    {copiedSilentKind === 'voice'
                      ? '已複製！請接著點下方「步驟 ② 安裝」'
                      : '步驟 ①：複製我的專屬 Siri 網址'}
                  </Text>
                </Pressable>

                <Pressable
                  style={({ pressed }) => [
                    styles.siriInstallBtn,
                    pressed && { opacity: 0.85 },
                  ]}
                  onPress={handleInstallSiriShortcut}
                >
                  <Ionicons name="sparkles" size={15} color="#FFFFFF" />
                  <Text style={styles.siriInstallBtnText}>
                    步驟 ②：一鍵安裝「秒記」Siri 捷徑（iOS）
                  </Text>
                </Pressable>
              </View>
              <Text style={styles.siriFootnote}>
                小提醒：安裝時會自動跳出提問框，直接「貼上」剛複製的網址按完成，就能立刻喊「嘿 Siri，秒記」開始語音記帳！
              </Text>
            </View>

            {/* 5-Second One-Tap Bank Email / LINE Pay Credit Card Shortcut Installer */}
            <View style={styles.emailBox}>
              <View style={styles.siriHeaderRow}>
                <Ionicons name="mail-unread" size={16} color="#93C5FD" />
                <Text style={styles.siriBoxTitle}>
                  銀行信／LINE Pay 綁卡自動記帳（5 秒一鍵安裝！）
                </Text>
              </View>
              <Text style={styles.siriBoxSub}>
                {iosLang === 'zh'
                  ? '開好信用卡免費消費 Email 通知，裝完這顆捷徑再到 捷徑 → 自動化 → 電子郵件（或 訊息）選「秒記 銀行信」，刷 LINE Pay 綁卡、Uber Eats、網購全自動入帳＋10 分鐘去重！'
                  : '開好信用卡免費消費 Email 通知，裝完這顆捷徑再到 Shortcuts → Automation → Email（或 Message）選「秒記 銀行信」，刷 LINE Pay 綁卡、Uber Eats、網購全自動入帳＋10 分鐘去重！'}
              </Text>
              <View style={styles.siriBtnStack}>
                <Pressable
                  style={({ pressed }) => [
                    styles.silentCopyBtnSecondary,
                    pressed && { opacity: 0.85 },
                  ]}
                  onPress={() => handleCopySilentUrl('email')}
                >
                  <Ionicons
                    name={
                      copiedSilentKind === 'email'
                        ? 'checkmark-circle'
                        : 'copy-outline'
                    }
                    size={15}
                    color="#5EEAD4"
                  />
                  <Text style={styles.silentCopyBtnSecText}>
                    {copiedSilentKind === 'email'
                      ? '已複製！請接著點下方「步驟 ② 安裝」'
                      : '步驟 ①：複製我的銀行信／簡訊靜默網址'}
                  </Text>
                </Pressable>

                <Pressable
                  style={({ pressed }) => [
                    styles.bankInstallBtn,
                    pressed && { opacity: 0.85 },
                  ]}
                  onPress={handleInstallBankEmailShortcut}
                >
                  <Ionicons name="download-outline" size={15} color="#FFFFFF" />
                  <Text style={styles.siriInstallBtnText}>
                    步驟 ②：一鍵安裝「秒記 銀行信」捷徑（iOS）
                  </Text>
                </Pressable>
              </View>
            </View>

            <View style={styles.silentBtnGrid}>
              <Pressable
                style={({ pressed }) => [
                  styles.silentCopyBtnSecondary,
                  pressed && { opacity: 0.85 },
                ]}
                onPress={() => handleCopySilentUrl('apple_pay')}
              >
                <Ionicons
                  name={
                    copiedSilentKind === 'apple_pay'
                      ? 'checkmark-circle'
                      : 'card-outline'
                  }
                  size={15}
                  color="#5EEAD4"
                />
                <Text style={styles.silentCopyBtnSecText}>
                  {copiedSilentKind === 'apple_pay'
                    ? '已複製 Apple Pay 靜默網址'
                    : '複製 Apple Pay 零彈窗靜默網址（1 積木版）'}
                </Text>
              </Pressable>
            </View>

            <Pressable
              style={({ pressed }) => [
                styles.silentTestBtn,
                pressed && { opacity: 0.85 },
                testingSilent && { opacity: 0.6 },
              ]}
              onPress={handleTestSilentBackground}
              disabled={testingSilent}
            >
              {testingSilent ? (
                <ActivityIndicator size="small" color="#F8FAFC" />
              ) : (
                <>
                  <Ionicons name="flask-outline" size={15} color="#F8FAFC" />
                  <Text style={styles.silentTestBtnText}>
                    立即測試背景靜默入帳（牛肉麵 NT$180）
                  </Text>
                </>
              )}
            </Pressable>

            <Pressable
              style={styles.silentGuideToggle}
              onPress={() => setShowSilentGuide((v) => !v)}
            >
              <Text style={styles.silentGuideToggleText}>
                {showSilentGuide
                  ? '收合設定教學（Apple Pay & 動作按鈕）'
                  : '看 30 秒設定教學：不跳 Safari & iPhone 15 Pro 動作按鈕'}
              </Text>
              <Ionicons
                name={showSilentGuide ? 'chevron-up' : 'chevron-down'}
                size={16}
                color="#94A3B8"
              />
            </Pressable>

            {showSilentGuide ? (
              <View style={styles.silentGuideBox}>
                {iosLang === 'zh' ? (
                  <>
                    <Text style={styles.silentGuideHeading}>
                      玩法 ①：Apple Pay 嗶卡「零彈窗」背景記帳（只要 1 個積木！）
                    </Text>
                    <Text style={styles.silentGuideStep}>
                      1. 打開 iPhone「捷徑」→ 底部中間「自動化」→ 右上角「+」→ 搜尋選「錢包」（舊版 iOS 叫「交易」）。
                    </Text>
                    <Text style={styles.silentGuideStep}>
                      2. 勾選要追蹤的信用卡 → 選「立即執行」→「下一步」→「新增空白自動化操作」。
                    </Text>
                    <Text style={styles.silentGuideStep}>
                      3. 只加 1 個動作「取得 URL 內容」，貼上上方「Apple Pay 零彈窗靜默網址」→ 點開箭頭把「方法」改 POST、「要求內文」維持 JSON → 新增 2 欄：左邊填 amount（右邊選 捷徑輸入 → 金額）、左邊填 merchant（右邊選 捷徑輸入 → 商家）→ 按完成！
                    </Text>

                    <Text style={[styles.silentGuideHeading, { marginTop: 10 }]}>
                      玩法 ②：綁定銀行消費 Email／簡訊（涵蓋 LINE Pay 綁信用卡！）
                    </Text>
                    <Text style={styles.silentGuideStep}>
                      1. 先點上方「一鍵安裝『秒記 銀行信』捷徑」並貼上你的銀行信靜默網址。
                    </Text>
                    <Text style={styles.silentGuideStep}>
                      2. 到 捷徑 →「自動化」→「+」→ 選「電子郵件」（或「訊息」），設定寄件銀行關鍵字 → 選「立即執行」→ 直接點選「秒記 銀行信」即完成！
                    </Text>

                    <Text style={[styles.silentGuideHeading, { marginTop: 10 }]}>
                      玩法 ③：iPhone 15 Pro 側邊動作按鈕秒記
                    </Text>
                    <Text style={styles.silentGuideStep}>
                      裝完「秒記」Siri 捷徑後，到 iPhone「設定 → 動作按鈕 → 捷徑」選擇「秒記」，付完現金長按側邊鍵就能 2 秒記完！
                    </Text>
                  </>
                ) : (
                  <>
                    <Text style={styles.silentGuideHeading}>
                      玩法 ①：Apple Pay 嗶卡「零彈窗」背景記帳（只要 1 個積木！）
                    </Text>
                    <Text style={styles.silentGuideStep}>
                      1. 打開 Shortcuts → 底部中間 Automation → 右上角 + → 搜尋選 Wallet（舊版 iOS 叫 Transaction）。
                    </Text>
                    <Text style={styles.silentGuideStep}>
                      2. 勾選信用卡 → 選 Run Immediately → Next → Create New Shortcut。
                    </Text>
                    <Text style={styles.silentGuideStep}>
                      3. 只加 1 個動作 Get Contents of URL，貼上「Apple Pay 零彈窗靜默網址」→ 點開箭頭把 Method 改 POST、Request Body 維持 JSON → 新增 2 欄：Key 填 amount（Value 選 Shortcut Input → Amount）、Key 填 merchant（Value 選 Shortcut Input → Merchant）→ 點 ✓ 完成！
                    </Text>

                    <Text style={[styles.silentGuideHeading, { marginTop: 10 }]}>
                      玩法 ②：綁定銀行消費 Email／簡訊（涵蓋 LINE Pay 綁信用卡！）
                    </Text>
                    <Text style={styles.silentGuideStep}>
                      1. 先點上方「一鍵安裝『秒記 銀行信』捷徑」並貼上你的銀行信靜默網址。
                    </Text>
                    <Text style={styles.silentGuideStep}>
                      2. 到 Shortcuts → Automation → + → 選 Email（或 Message），設定寄件銀行關鍵字 → 選 Run Immediately → 直接點選「秒記 銀行信」即完成！
                    </Text>

                    <Text style={[styles.silentGuideHeading, { marginTop: 10 }]}>
                      玩法 ③：iPhone 15 Pro 側邊動作按鈕秒記
                    </Text>
                    <Text style={styles.silentGuideStep}>
                      裝完「秒記」Siri 捷徑後，到 iPhone Settings → Action Button → Shortcut 選擇「秒記」，付完現金長按側邊鍵就能 2 秒記完！
                    </Text>
                  </>
                )}
              </View>
            ) : null}
          </>
        ) : null}
      </View>

      {/* Card 1: Legacy Deep Link (Native Expo Go / Dev only — hidden on Web PWA to avoid Safari/PWA storage split) */}
      {Platform.OS !== 'web' ? (
      <View style={styles.heroCard}>
        <View style={styles.heroHeaderRow}>
          <View style={styles.heroTitleGroup}>
            <View style={styles.heroIconBox}>
              <Ionicons name="card-outline" size={20} color="#5EEAD4" />
            </View>
            <View>
              <Text style={styles.heroTitle}>Apple Pay 刷卡自動記帳</Text>
              <Text style={styles.heroSubtitle}>
                透過 iPhone「捷徑」交易自動化即時入帳
              </Text>
            </View>
          </View>
        </View>

        <View style={styles.urlBox}>
          <Text style={styles.urlLabel}>你的 Deep Link 網址格式</Text>
          <Text style={styles.urlText} selectable>
            {shortcutTemplateUrl}
          </Text>
        </View>

        <View style={styles.heroBtnRow}>
          <Pressable
            style={({ pressed }) => [
              styles.heroPrimaryBtn,
              pressed && { opacity: 0.85 },
            ]}
            onPress={handleCopyUrl}
          >
            <Ionicons
              name={copiedNotice ? 'checkmark' : 'copy-outline'}
              size={16}
              color="#0F172A"
            />
            <Text style={styles.heroPrimaryBtnText}>
              {copiedNotice ? '已複製網址' : '1. 複製網址'}
            </Text>
          </Pressable>

          <Pressable
            style={({ pressed }) => [
              styles.heroSecondaryBtn,
              pressed && { opacity: 0.8 },
            ]}
            onPress={handleOpenShortcutsApp}
          >
            <Ionicons name="open-outline" size={16} color="#5EEAD4" />
            <Text style={styles.heroSecondaryBtnText}>2. 開啟 Shortcuts</Text>
          </Pressable>
        </View>

        <Pressable
          style={({ pressed }) => [
            styles.simBtn,
            pressed && { opacity: 0.8 },
          ]}
          onPress={handleSimulateApplePay}
        >
          <Ionicons name="flash-outline" size={15} color="#CBD5E1" />
          <Text style={styles.simBtnText}>先模擬一筆 Apple Pay 刷卡測試看看</Text>
        </Pressable>

        {/* Step-by-step Shortcut Guide (Collapsible) */}
        <Pressable
          style={styles.guideToggleRow}
          onPress={() => {
            Haptics.selectionAsync();
            setShowShortcutGuide((v) => !v);
          }}
        >
          <Text style={styles.guideTitle}>
            iPhone Shortcuts 設定步驟（點此{showShortcutGuide ? '收合' : '展開'}）
          </Text>
          <Ionicons
            name={showShortcutGuide ? 'chevron-up' : 'chevron-down'}
            size={16}
            color="#94A3B8"
          />
        </Pressable>

        {showShortcutGuide ? (
          <View style={styles.guideBox}>
            <Text style={styles.guideStep}>
              1. 切到底部中間 <Text style={styles.codeInline}>Automation</Text> 分頁 → 點右上角{' '}
              <Text style={styles.codeInline}>+</Text>（不要在一般動作裡搜 Wallet）
            </Text>
            <Text style={styles.guideStep}>
              2. 選擇 <Text style={styles.codeInline}>Transaction</Text> → 勾選卡片 → 選{' '}
              <Text style={styles.codeInline}>Run Immediately</Text> → 點 Next
            </Text>
            <Text style={styles.guideStep}>
              3. 點 <Text style={styles.codeInline}>Create New Shortcut</Text>，先搜尋加入動作{' '}
              <Text style={styles.codeInline}>URL Encode</Text>，把 Input 設為 Shortcut Input →{' '}
              <Text style={styles.codeInline}>Merchant</Text>
            </Text>
            <Text style={styles.guideStep}>
              4. 再加入 <Text style={styles.codeInline}>Text</Text> 貼上網址＋變數{' '}
              <Text style={styles.codeInline}>Amount</Text> ＋{' '}
              <Text style={styles.codeInline}>&amp;merchant=</Text> ＋{' '}
              <Text style={styles.codeInline}>URL Encoded Text</Text>，最後接{' '}
              <Text style={styles.codeInline}>Open URLs</Text>
            </Text>
            <Text style={styles.guideStep}>
              5. 點右上角 <Text style={styles.codeInline}>✓</Text> 即完成！
            </Text>
          </View>
        ) : null}
      </View>
      ) : null}

      {/* Card 2: Bank SMS / Email Smart Parser + Cross-Source Dedup */}
      <View style={styles.card}>
        <View style={styles.cardHeaderRow}>
          <View style={styles.cardTitleWrap}>
            <Ionicons
              name="mail-unread-outline"
              size={20}
              color={Colors.primary}
            />
            <Text style={styles.cardTitle}>銀行簡訊 / Email 手動貼上解析</Text>
          </View>
          <View style={styles.badge}>
            <Text style={styles.badgeText}>10分鐘去重</Text>
          </View>
        </View>

        <Text style={styles.cardDesc}>
          可直接貼上銀行刷卡簡訊或消費通知信內容（如滙豐{' '}
          <Text style={styles.boldText}>{'<新臺幣 TWD>371元'}</Text>
          ），系統會自動擷取金額、商家與分類；10 分鐘內同金額自動合併不重複。
        </Text>

        {Platform.OS !== 'web' ? (
        <View style={styles.parseUrlBox}>
          <Text style={styles.parseUrlLabel}>Shortcuts（Message / Email）專用網址</Text>
          <Text style={styles.parseUrlText} selectable>
            {parseShortcutTemplateUrl}
          </Text>
          <Pressable
            style={styles.copySmallBtn}
            onPress={handleCopyParseUrl}
          >
            <Ionicons
              name={copiedParseNotice ? 'checkmark' : 'copy-outline'}
              size={14}
              color={Colors.primaryDark}
            />
            <Text style={styles.copySmallBtnText}>
              {copiedParseNotice ? '已複製 /parse 網址' : '複製 /parse 網址前綴'}
            </Text>
          </Pressable>
        </View>
        ) : null}

        <TextInput
          style={styles.pasteInput}
          value={rawNotifText}
          onChangeText={setRawNotifText}
          placeholder="貼上銀行刷卡簡訊或消費 Email 內文直接解析測試…"
          placeholderTextColor={Colors.inkMuted}
          multiline
          textAlignVertical="top"
        />

        <Pressable
          style={({ pressed }) => [
            styles.importPrimaryBtn,
            pressed && { backgroundColor: Colors.primaryDark },
          ]}
          onPress={handleParsePastedText}
        >
          <Ionicons name="sparkles-outline" size={18} color="#FFFFFF" />
          <Text style={styles.importPrimaryBtnText}>解析貼上內容並入帳</Text>
        </Pressable>

        <View style={styles.dedupTestRow}>
          <Pressable
            style={({ pressed }) => [
              styles.dedupTestBtn,
              pressed && { opacity: 0.75 },
            ]}
            onPress={handleTestHsbcEmail}
          >
            <Text style={styles.dedupTestBtnText}>① 測滙豐信 NT$371</Text>
          </Pressable>
          <Pressable
            style={({ pressed }) => [
              styles.dedupTestBtn,
              pressed && { opacity: 0.75 },
            ]}
            onPress={handleTestUberEatsMerge}
          >
            <Text style={styles.dedupTestBtnText}>② 測同筆合併 Uber Eats</Text>
          </Pressable>
        </View>
      </View>

      {/* Card 3: Taiwan Carrier CSV Import */}
      <View style={styles.card}>
        <View style={styles.cardHeaderRow}>
          <View style={styles.cardTitleWrap}>
            <Ionicons
              name="document-text-outline"
              size={20}
              color={Colors.primary}
            />
            <Text style={styles.cardTitle}>財政部載具 / 發票 CSV 匯入</Text>
          </View>
          <View style={styles.badge}>
            <Text style={styles.badgeText}>SQL 防重複</Text>
          </View>
        </View>

        <Text style={styles.cardDesc}>
          從「財政部電子發票平台」或發票 App 匯出 CSV 到 iPhone「檔案」後直接選取。支援民國年（如{' '}
          <Text style={styles.boldText}>115/12/26</Text>
          ）、自動略過作廢發票、依發票號碼自動去重並分類。
        </Text>

        <Pressable
          style={({ pressed }) => [
            styles.importPrimaryBtn,
            pressed && { backgroundColor: Colors.primaryDark },
            importing && { opacity: 0.6 },
          ]}
          onPress={handlePickCsvFile}
          disabled={importing}
        >
          <Ionicons name="folder-open-outline" size={19} color="#FFFFFF" />
          <Text style={styles.importPrimaryBtnText}>
            {importing ? '正在解析與寫入 SQLite…' : '選擇 CSV 檔案匯入'}
          </Text>
        </Pressable>

        <Pressable
          style={({ pressed }) => [
            styles.importSecondaryBtn,
            pressed && { opacity: 0.75 },
          ]}
          onPress={handleTestSampleCsv}
          disabled={importing}
        >
          <Ionicons name="flask-outline" size={16} color={Colors.primaryDark} />
          <Text style={styles.importSecondaryBtnText}>
            用範例載具 CSV 測試匯入（按兩次可驗證防重複）
          </Text>
        </Pressable>

        {lastResult ? (
          <View style={styles.resultStrip}>
            <View style={styles.resultItem}>
              <Text style={styles.resultNum}>{lastResult.inserted}</Text>
              <Text style={styles.resultLabel}>新增筆數</Text>
            </View>
            <View style={styles.resultDivider} />
            <View style={styles.resultItem}>
              <Text style={[styles.resultNum, { color: Colors.inkSecondary }]}>
                {lastResult.duplicates}
              </Text>
              <Text style={styles.resultLabel}>重複略過</Text>
            </View>
            <View style={styles.resultDivider} />
            <View style={styles.resultItem}>
              <Text style={[styles.resultNum, { color: Colors.warning }]}>
                {lastResult.skipped}
              </Text>
              <Text style={styles.resultLabel}>作廢/無效</Text>
            </View>
          </View>
        ) : null}
      </View>

      {/* Card 3: Auto-Classification Rules Preview */}
      <View style={styles.card}>
        <View style={styles.cardHeaderRow}>
          <Text style={styles.cardTitle}>內建台灣商家自動分類規則</Text>
          <Text style={styles.cardSub}>自動套用</Text>
        </View>
        {KEYWORD_HIGHLIGHTS.map((item) => {
          const cat = getCategoryConfig(item.key);
          return (
            <View key={item.key} style={styles.ruleRow}>
              <View
                style={[styles.ruleCatPill, { backgroundColor: cat.bgColor }]}
              >
                <Ionicons
                  name={cat.icon as keyof typeof Ionicons.glyphMap}
                  size={13}
                  color={cat.color}
                />
                <Text style={[styles.ruleCatText, { color: cat.color }]}>
                  {cat.label}
                </Text>
              </View>
              <Text style={styles.ruleExamples} numberOfLines={2}>
                {item.examples}
              </Text>
            </View>
          );
        })}
        <Text style={styles.ruleFootnote}>
          💡 範例測試刷卡會以 {formatCurrency(89)} ~ {formatCurrency(850)}{' '}
          寫入 SQLite，之後隨時可在「SQL 報表」清空測試資料。
        </Text>
      </View>
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    minHeight: 0,
    backgroundColor: Colors.background,
  },
  content: {
    padding: 16,
    paddingBottom: 32,
  },
  heroCard: {
    backgroundColor: Colors.cardDark,
    borderRadius: 20,
    padding: 18,
    marginBottom: 16,
    ...Shadows.floating,
  },
  heroHeaderRow: {
    marginBottom: 14,
  },
  heroTitleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  heroIconBox: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: Colors.cardDarkSecondary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroTitle: {
    color: '#FFFFFF',
    fontSize: 17,
    fontWeight: '800',
  },
  heroSubtitle: {
    color: '#94A3B8',
    fontSize: 12,
    marginTop: 2,
  },
  urlBox: {
    backgroundColor: Colors.cardDarkSecondary,
    borderRadius: 12,
    padding: 12,
    marginBottom: 12,
  },
  urlLabel: {
    color: '#94A3B8',
    fontSize: 11,
    marginBottom: 4,
  },
  urlText: {
    color: '#5EEAD4',
    fontSize: 12,
    fontFamily: 'Courier',
  },
  heroBtnRow: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 10,
  },
  simBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 9,
    borderRadius: 10,
    backgroundColor: 'rgba(255,255,255,0.06)',
    marginBottom: 14,
  },
  simBtnText: {
    color: '#CBD5E1',
    fontSize: 12,
    fontWeight: '600',
  },
  heroPrimaryBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: '#5EEAD4',
    paddingVertical: 11,
    borderRadius: 12,
  },
  heroPrimaryBtnText: {
    color: '#0F172A',
    fontSize: 13,
    fontWeight: '700',
  },
  heroSecondaryBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: Colors.cardDarkSecondary,
    borderWidth: 1,
    borderColor: '#334155',
    paddingVertical: 11,
    borderRadius: 12,
  },
  heroSecondaryBtnText: {
    color: '#F8FAFC',
    fontSize: 13,
    fontWeight: '700',
  },
  guideToggleRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderTopWidth: 1,
    borderTopColor: '#1E293B',
    paddingTop: 12,
  },
  guideBox: {
    paddingTop: 10,
    gap: 6,
  },
  webCaveatText: {
    color: '#FCD34D',
    fontSize: 12,
    lineHeight: 18,
    marginBottom: 4,
  },
  guideTitle: {
    color: '#F8FAFC',
    fontSize: 13,
    fontWeight: '700',
    marginBottom: 2,
  },
  guideStep: {
    color: '#CBD5E1',
    fontSize: 12,
    lineHeight: 18,
  },
  codeInline: {
    color: '#5EEAD4',
    fontFamily: 'Courier',
  },
  card: {
    backgroundColor: Colors.surface,
    borderRadius: 18,
    padding: 16,
    marginBottom: 16,
    ...Shadows.card,
  },
  cardHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  cardTitleWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  cardTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: Colors.ink,
  },
  cardSub: {
    fontSize: 12,
    color: Colors.inkMuted,
  },
  badge: {
    backgroundColor: Colors.primaryLight,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
  },
  badgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: Colors.primaryDark,
  },
  cardDesc: {
    fontSize: 13,
    color: Colors.inkSecondary,
    lineHeight: 20,
    marginBottom: 14,
  },
  boldText: {
    fontWeight: '700',
    color: Colors.ink,
  },
  importPrimaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: Colors.primary,
    paddingVertical: 13,
    borderRadius: 12,
    marginBottom: 10,
  },
  importPrimaryBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
  importSecondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: Colors.primaryLight,
    paddingVertical: 11,
    paddingHorizontal: 12,
    borderRadius: 12,
  },
  importSecondaryBtnText: {
    color: Colors.primaryDark,
    fontSize: 12,
    fontWeight: '700',
  },
  parseUrlBox: {
    backgroundColor: Colors.background,
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: Colors.border,
    marginBottom: 12,
  },
  parseUrlLabel: {
    fontSize: 11,
    color: Colors.inkMuted,
    marginBottom: 4,
  },
  parseUrlText: {
    fontSize: 11,
    fontFamily: 'Courier',
    color: Colors.ink,
    marginBottom: 8,
  },
  copySmallBtn: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: Colors.primaryLight,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },
  copySmallBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: Colors.primaryDark,
  },
  pasteInput: {
    backgroundColor: Colors.background,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: Colors.border,
    padding: 12,
    minHeight: 74,
    fontSize: 13,
    color: Colors.ink,
    marginBottom: 10,
  },
  dedupTestRow: {
    flexDirection: 'row',
    gap: 8,
  },
  dedupTestBtn: {
    flex: 1,
    backgroundColor: Colors.primaryLight,
    paddingVertical: 10,
    paddingHorizontal: 8,
    borderRadius: 10,
    alignItems: 'center',
  },
  dedupTestBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: Colors.primaryDark,
  },
  resultStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Colors.background,
    borderRadius: 12,
    paddingVertical: 12,
    marginTop: 14,
  },
  resultItem: {
    flex: 1,
    alignItems: 'center',
  },
  resultDivider: {
    width: 1,
    height: 26,
    backgroundColor: Colors.border,
  },
  resultNum: {
    fontSize: 20,
    fontWeight: '800',
    color: Colors.primary,
    fontVariant: ['tabular-nums'],
  },
  resultLabel: {
    fontSize: 11,
    color: Colors.inkMuted,
    marginTop: 2,
  },
  ruleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: 9,
  },
  ruleCatPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 8,
    width: 68,
    justifyContent: 'center',
  },
  ruleCatText: {
    fontSize: 12,
    fontWeight: '700',
  },
  ruleExamples: {
    flex: 1,
    fontSize: 12,
    color: Colors.inkSecondary,
    lineHeight: 17,
  },
  ruleFootnote: {
    fontSize: 11,
    color: Colors.inkMuted,
    marginTop: 6,
    lineHeight: 17,
  },
  silentCard: {
    backgroundColor: '#0B1324',
    borderRadius: 22,
    padding: 18,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: '#1E3A5F',
    ...Shadows.floating,
  },
  silentBadgeRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  silentBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#5EEAD4',
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
  },
  silentBadgeText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#0F172A',
  },
  rotateText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#94A3B8',
  },
  silentTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: '#FFFFFF',
    marginBottom: 4,
  },
  silentSubtitle: {
    fontSize: 12,
    color: '#CBD5E1',
    lineHeight: 18,
    marginBottom: 12,
  },
  langSwitchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#111827',
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 7,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#1F2937',
  },
  langSwitchLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: '#94A3B8',
  },
  langSwitchPills: {
    flexDirection: 'row',
    gap: 6,
  },
  langPill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
    backgroundColor: '#1E293B',
  },
  langPillActive: {
    backgroundColor: '#5EEAD4',
  },
  langPillText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#94A3B8',
  },
  langPillTextActive: {
    color: '#0F172A',
  },
  silentLoginNotice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(253, 230, 138, 0.12)',
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: 'rgba(253, 230, 138, 0.25)',
  },
  silentLoginNoticeText: {
    flex: 1,
    fontSize: 12,
    color: '#FDE68A',
    lineHeight: 18,
  },
  silentLoadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 10,
  },
  silentLoadingText: {
    fontSize: 13,
    color: '#94A3B8',
  },
  silentBtnGrid: {
    gap: 8,
    marginBottom: 10,
  },
  siriBox: {
    backgroundColor: 'rgba(15, 118, 110, 0.22)',
    borderRadius: 14,
    padding: 13,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: 'rgba(94, 234, 212, 0.35)',
  },
  emailBox: {
    backgroundColor: 'rgba(37, 99, 235, 0.16)',
    borderRadius: 14,
    padding: 13,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: 'rgba(147, 197, 253, 0.32)',
  },
  bankInstallBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: '#0284C7',
    paddingVertical: 11,
    borderRadius: 12,
  },
  siriHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 4,
  },
  siriBoxTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: '#FFFFFF',
    flex: 1,
  },
  siriBoxSub: {
    fontSize: 12,
    color: '#CBD5E1',
    lineHeight: 17,
    marginBottom: 10,
  },
  siriBtnStack: {
    gap: 8,
  },
  siriInstallBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: '#2563EB',
    paddingVertical: 11,
    borderRadius: 12,
  },
  siriInstallBtnText: {
    fontSize: 13,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  siriFootnote: {
    fontSize: 11,
    color: '#94A3B8',
    lineHeight: 16,
    marginTop: 8,
  },
  silentCopyBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: '#5EEAD4',
    paddingVertical: 11,
    borderRadius: 12,
  },
  silentCopyBtnText: {
    fontSize: 13,
    fontWeight: '800',
    color: '#0F172A',
  },
  silentCopyBtnSecondary: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: '#1E293B',
    borderWidth: 1,
    borderColor: '#334155',
    paddingVertical: 10,
    borderRadius: 12,
  },
  silentCopyBtnSecText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#E2E8F0',
  },
  silentTestBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: '#0F766E',
    paddingVertical: 11,
    borderRadius: 12,
    marginBottom: 10,
  },
  silentTestBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#F8FAFC',
  },
  silentGuideToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 6,
  },
  silentGuideToggleText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#94A3B8',
  },
  silentGuideBox: {
    marginTop: 10,
    backgroundColor: '#111827',
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: '#1F2937',
  },
  silentGuideHeading: {
    fontSize: 12,
    fontWeight: '800',
    color: '#5EEAD4',
    marginBottom: 5,
  },
  silentGuideStep: {
    fontSize: 12,
    color: '#CBD5E1',
    lineHeight: 18,
    marginBottom: 4,
  },
});
