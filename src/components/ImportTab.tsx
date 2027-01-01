import React, { useMemo, useState } from 'react';
import {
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
import { Colors, Shadows, formatCurrency } from '../theme';
import { ImportResult } from '../types';
import { buildSampleCarrierCsv, parseCarrierCsv } from '../utils/csvImporter';

interface ImportTabProps {
  onDataChanged: () => void;
  onSimulateDeepLink: (url: string) => Promise<void>;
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
      {/* Card 1: Apple Pay Shortcuts Auto-Log */}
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
            {Platform.OS === 'web' ? (
              <Text style={styles.webCaveatText}>
                💡 網頁版小提醒：iOS 的「Safari 分頁」與「加入主畫面」資料儲存空間彼此獨立；若要讓捷徑自動寫入，建議直接在 Safari 分頁使用，或等未來安裝原生 App 版。
              </Text>
            ) : null}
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

      {/* Card 2: Bank SMS / Email Smart Parser + Cross-Source Dedup */}
      <View style={styles.card}>
        <View style={styles.cardHeaderRow}>
          <View style={styles.cardTitleWrap}>
            <Ionicons
              name="mail-unread-outline"
              size={20}
              color={Colors.primary}
            />
            <Text style={styles.cardTitle}>銀行簡訊 / Email 智慧解析</Text>
          </View>
          <View style={styles.badge}>
            <Text style={styles.badgeText}>10分鐘去重</Text>
          </View>
        </View>

        <Text style={styles.cardDesc}>
          涵蓋線上刷卡（Uber Eats、網購、LINE Pay）與各家銀行通知，支援滙豐{' '}
          <Text style={styles.boldText}>{'<新臺幣 TWD>371元'}</Text>{' '}
          等常見格式。多來源在 10 分鐘內收到同金額會自動合併、不重複記帳。
        </Text>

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
});
