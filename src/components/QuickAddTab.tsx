import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import {
  EXPENSE_CATEGORIES,
  INCOME_CATEGORIES,
  QUICK_AMOUNTS,
  getCategoryConfig,
} from '../constants/categories';
import {
  addTransaction,
  deleteTransaction,
  getMonthTotal,
  getRecentTransactions,
  getTodayTotal,
} from '../db/database';
import { supabase } from '../lib/supabase';
import { Colors, Shadows, formatCurrency } from '../theme';
import { Transaction, TransactionType } from '../types';
import { trackEvent } from '../utils/analytics';
import { syncInboxTransactions } from '../utils/cloudSync';
import { parseQuickPhrase } from '../utils/quickPhraseParser';
import { useFontScale } from '../utils/fontScale';
import { CloudAccountCard } from './CloudAccountCard';
import { FontSizeModal } from './FontSizeControl';
import {
  addDaysToToday,
  formatDateGroupLabel,
  formatTimeShort,
  getLocalDateString,
  getLocalISOTimestamp,
  getYearMonthString,
  isValidDateString,
} from '../utils/date';

interface QuickAddTabProps {
  dataVersion: number;
  onDataChanged: () => void;
  onOpenGuide: () => void;
  openCloudTrigger?: number;
  showInstallBanner?: boolean;
  onPressInstallPwa?: () => void;
  onDismissInstallBanner?: () => void;
}

export const QuickAddTab: React.FC<QuickAddTabProps> = ({
  dataVersion,
  onDataChanged,
  onOpenGuide,
  openCloudTrigger = 0,
  showInstallBanner = false,
  onPressInstallPwa,
  onDismissInstallBanner,
}) => {
  const [viewMode, setViewMode] = useState<'add' | 'list'>('add');
  const [listFilter, setListFilter] = useState<'all' | 'expense' | 'income'>('all');
  const [txType, setTxType] = useState<TransactionType>('expense');
  const [dateMode, setDateMode] = useState<'today' | 'yesterday' | 'dayBefore' | 'custom'>('today');
  const [customDateText, setCustomDateText] = useState(addDaysToToday(-1));
  const [amountText, setAmountText] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('food');
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const [monthExpense, setMonthExpense] = useState(0);
  const [monthIncome, setMonthIncome] = useState(0);
  const [todayTotal, setTodayTotal] = useState(0);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [cloudModalVisible, setCloudModalVisible] = useState(false);
  const [fontModalVisible, setFontModalVisible] = useState(false);
  const [cloudUserEmail, setCloudUserEmail] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const { preset: fontPreset } = useFontScale();

  const handleManualRefresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    try {
      await syncInboxTransactions().catch(() => ({ synced: 0, merged: 0 }));
      onDataChanged();
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        if ('serviceWorker' in navigator) {
          const reg = await navigator.serviceWorker
            .getRegistration()
            .catch(() => undefined);
          await reg?.update().catch(() => {});
        }
        window.location.reload();
        return;
      }
      await loadData();
      showToast('已同步並重新整理完成');
    } finally {
      setRefreshing(false);
    }
  };

  useEffect(() => {
    if (openCloudTrigger > 0) {
      setCloudModalVisible(true);
    }
  }, [openCloudTrigger]);

  // 一句話 / 語音秒記
  const [phraseText, setPhraseText] = useState('');
  const [isListening, setIsListening] = useState(false);
  const [voiceHint, setVoiceHint] = useState<string | null>(null);
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView> | null>(null);
  const phraseInputRef = useRef<React.ComponentRef<typeof TextInput> | null>(null);
  const recognitionRef = useRef<{ stop: () => void; abort?: () => void } | null>(null);
  const voiceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const parsedPhrase = useMemo(() => parseQuickPhrase(phraseText), [phraseText]);

  const stopVoiceSession = useCallback(() => {
    if (voiceTimerRef.current) {
      clearTimeout(voiceTimerRef.current);
      voiceTimerRef.current = null;
    }
    try {
      recognitionRef.current?.abort?.();
      recognitionRef.current?.stop();
    } catch {
      // ignore
    }
    recognitionRef.current = null;
    setIsListening(false);
  }, []);

  useEffect(() => {
    return () => {
      stopVoiceSession();
    };
  }, [stopVoiceSession]);

  const handleToggleVoice = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setVoiceHint(null);
    if (isListening) {
      stopVoiceSession();
      return;
    }

    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      const ua = window.navigator?.userAgent ?? '';
      const isIOS =
        /iPad|iPhone|iPod/.test(ua) ||
        (ua.includes('Macintosh') && 'ontouchend' in document);
      const isStandalone =
        window.matchMedia?.('(display-mode: standalone)').matches ||
        Boolean((window.navigator as { standalone?: boolean }).standalone);

      // iPhone 主畫面 PWA（standalone）裡 iOS WebKit 的 SpeechRecognition 會靜默卡死，
      // 直接聚焦輸入框並引導使用 iPhone 原生鍵盤聽寫（最穩、離線也可用）
      if (isIOS && isStandalone) {
        phraseInputRef.current?.focus();
        setVoiceHint('已就緒！點 iPhone 鍵盤右下角 🎤 直接口說（例：牛肉麵 180）');
        return;
      }

      const w = window as unknown as {
        SpeechRecognition?: new () => {
          lang: string;
          interimResults: boolean;
          continuous: boolean;
          onresult: ((e: { results: ArrayLike<{ 0: { transcript: string } }> }) => void) | null;
          onerror: ((e: { error?: string }) => void) | null;
          onend: (() => void) | null;
          start: () => void;
          stop: () => void;
          abort?: () => void;
        };
        webkitSpeechRecognition?: new () => {
          lang: string;
          interimResults: boolean;
          continuous: boolean;
          onresult: ((e: { results: ArrayLike<{ 0: { transcript: string } }> }) => void) | null;
          onerror: ((e: { error?: string }) => void) | null;
          onend: (() => void) | null;
          start: () => void;
          stop: () => void;
          abort?: () => void;
        };
      };
      const SpeechCtor = w.SpeechRecognition || w.webkitSpeechRecognition;
      if (SpeechCtor) {
        try {
          const rec = new SpeechCtor();
          rec.lang = 'zh-TW';
          rec.interimResults = true;
          rec.continuous = false;
          let gotResult = false;

          rec.onresult = (event) => {
            gotResult = true;
            let combined = '';
            for (let i = 0; i < event.results.length; i += 1) {
              combined += event.results[i][0].transcript;
            }
            setPhraseText(combined.trim());
          };
          rec.onerror = (e) => {
            stopVoiceSession();
            if (e?.error === 'not-allowed' || e?.error === 'service-not-allowed') {
              phraseInputRef.current?.focus();
              setVoiceHint('未開啟瀏覽器麥克風權限，改點鍵盤右下角 🎤 也能直接語音輸入喔！');
            } else if (e?.error !== 'aborted') {
              phraseInputRef.current?.focus();
              setVoiceHint('沒聽到聲音，可直接再試一次或用鍵盤 🎤 聽寫。');
            }
          };
          rec.onend = () => {
            stopVoiceSession();
            if (!gotResult) {
              phraseInputRef.current?.focus();
            }
          };
          recognitionRef.current = rec;
          setIsListening(true);
          rec.start();

          // 安全超時：10 秒內若未結束自動停止，避免卡住
          voiceTimerRef.current = setTimeout(() => {
            stopVoiceSession();
            if (!gotResult) {
              phraseInputRef.current?.focus();
              setVoiceHint('語音逾時已自動停止，改點鍵盤右下角 🎤 聽寫最穩定！');
            }
          }, 10000);
          return;
        } catch {
          stopVoiceSession();
        }
      }
    }

    phraseInputRef.current?.focus();
    setVoiceHint('已就緒！點鍵盤右下角 🎤 麥克風直接口說，例：牛肉麵 180');
  };

  const handleQuickPhraseSubmit = async () => {
    if (!parsedPhrase) {
      Alert.alert(
        '還缺少金額喔',
        '請輸入包含金額的一句話，例如：\n• 7-11 拿鐵 55\n• 昨天牛肉麵 180\n• 計程車 230'
      );
      return;
    }
    if (submitting) return;
    setSubmitting(true);
    try {
      await addTransaction(
        parsedPhrase.amount,
        parsedPhrase.category,
        parsedPhrase.note,
        parsedPhrase.createdAt,
        undefined,
        'quick_phrase',
        parsedPhrase.txType
      );
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      trackEvent('add_transaction', {
        type: parsedPhrase.txType,
        category: parsedPhrase.category,
        mode: 'quick_phrase',
      });
      const catLabel = getCategoryConfig(parsedPhrase.category).label;
      const datePrefix =
        parsedPhrase.dateLabel === '今天' ? '' : `（${parsedPhrase.dateLabel}）`;
      setPhraseText('');
      Keyboard.dismiss();
      showToast(
        parsedPhrase.txType === 'income'
          ? `⚡ 已秒記收入${datePrefix} ${catLabel} +${formatCurrency(parsedPhrase.amount)}`
          : `⚡ 已秒記${datePrefix} ${parsedPhrase.note}（${catLabel} ${formatCurrency(parsedPhrase.amount)}）`
      );
      onDataChanged();
    } catch (err) {
      Alert.alert('儲存失敗', String(err));
    } finally {
      setSubmitting(false);
    }
  };

  useEffect(() => {
    let mounted = true;
    supabase.auth.getSession().then(({ data }) => {
      if (mounted) setCloudUserEmail(data.session?.user?.email ?? null);
    });
    const { data: listener } = supabase.auth.onAuthStateChange(
      (_event, session) => {
        setCloudUserEmail(session?.user?.email ?? null);
      }
    );
    return () => {
      mounted = false;
      listener.subscription.unsubscribe();
    };
  }, []);

  const loadData = useCallback(async () => {
    const currentYM = getYearMonthString();
    const [mExp, mInc, tTotal, recent] = await Promise.all([
      getMonthTotal(currentYM, 'expense'),
      getMonthTotal(currentYM, 'income'),
      getTodayTotal('expense'),
      getRecentTransactions(50),
    ]);
    setMonthExpense(mExp);
    setMonthIncome(mInc);
    setTodayTotal(tTotal);
    setTransactions(recent);
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData, dataVersion]);

  const showToast = useCallback((message: string) => {
    setToast(message);
    setTimeout(() => {
      setToast((prev) => (prev === message ? null : prev));
    }, 1800);
  }, []);

  const handleQuickAmount = (delta: number) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    const current = Number(amountText) || 0;
    setAmountText(String(current + delta));
  };

  const handleSelectCategory = (key: string) => {
    Haptics.selectionAsync();
    setSelectedCategory(key);
  };

  const handleSwitchType = (nextType: TransactionType) => {
    if (nextType === txType) return;
    Haptics.selectionAsync();
    setTxType(nextType);
    setSelectedCategory(nextType === 'income' ? 'inc_salary' : 'food');
  };

  const resolvedDateString = useMemo(() => {
    if (dateMode === 'today') return getLocalDateString();
    if (dateMode === 'yesterday') return addDaysToToday(-1);
    if (dateMode === 'dayBefore') return addDaysToToday(-2);
    return customDateText.trim();
  }, [dateMode, customDateText]);

  const shiftCustomDate = (deltaDays: number) => {
    Haptics.selectionAsync();
    const base = isValidDateString(customDateText.trim())
      ? new Date(`${customDateText.trim()}T12:00:00`)
      : new Date();
    base.setDate(base.getDate() + deltaDays);
    setCustomDateText(getLocalDateString(base));
  };

  const handleSubmit = async () => {
    const parsedAmount = Number(amountText);
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
      Alert.alert('請輸入金額', '輸入大於 0 的金額就能 3 秒完成記帳！');
      return;
    }

    if (dateMode === 'custom' && !isValidDateString(resolvedDateString)) {
      Alert.alert('日期格式錯誤', '請輸入 YYYY-MM-DD，例如 2026-12-29');
      return;
    }

    const nowIso = getLocalISOTimestamp();
    const createdAt =
      dateMode === 'today'
        ? nowIso
        : `${resolvedDateString}T${nowIso.slice(11, 19)}`;

    setSubmitting(true);
    try {
      await addTransaction(
        parsedAmount,
        selectedCategory,
        note,
        createdAt,
        undefined,
        'manual',
        txType
      );
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      trackEvent('add_transaction', {
        type: txType,
        category: selectedCategory,
        date_mode: dateMode,
      });
      const catLabel = getCategoryConfig(selectedCategory).label;
      const datePrefix =
        dateMode === 'today'
          ? ''
          : `（${formatDateGroupLabel(resolvedDateString)}）`;
      setAmountText('');
      setNote('');
      Keyboard.dismiss();
      showToast(
        txType === 'income'
          ? `已記收入${datePrefix} ${catLabel} +${formatCurrency(parsedAmount)}`
          : `已記一筆${datePrefix} ${catLabel} ${formatCurrency(parsedAmount)}`
      );
      onDataChanged();
    } catch (err) {
      Alert.alert('儲存失敗', String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = (tx: Transaction) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    const cat = getCategoryConfig(tx.category);
    Alert.alert(
      '刪除這筆紀錄？',
      `${tx.note || cat.label}（${formatCurrency(tx.amount)}）`,
      [
        { text: '取消', style: 'cancel' },
        {
          text: '刪除',
          style: 'destructive',
          onPress: async () => {
            await deleteTransaction(tx.id);
            onDataChanged();
          },
        },
      ]
    );
  };

  const handleTrySamplePhrase = (sample: string) => {
    Haptics.selectionAsync();
    setViewMode('add');
    setPhraseText(sample);
    setVoiceHint(null);
    scrollRef.current?.scrollTo({ y: 0, animated: true });
    showToast('已帶入上方範例預覽（尚未存檔），滿意再按「秒記」或按 × 清除');
  };

  const groupedTransactions = useMemo(() => {
    const filtered =
      viewMode === 'list' && listFilter !== 'all'
        ? transactions.filter((tx) => (tx.type ?? 'expense') === listFilter)
        : transactions;

    const map = new Map<
      string,
      { date: string; expenseTotal: number; incomeTotal: number; items: Transaction[] }
    >();
    for (const tx of filtered) {
      const dateStr = tx.created_at.slice(0, 10);
      const existing = map.get(dateStr);
      const isIncome = tx.type === 'income';
      if (existing) {
        existing.items.push(tx);
        if (isIncome) existing.incomeTotal += tx.amount;
        else existing.expenseTotal += tx.amount;
      } else {
        map.set(dateStr, {
          date: dateStr,
          expenseTotal: isIncome ? 0 : tx.amount,
          incomeTotal: isIncome ? tx.amount : 0,
          items: [tx],
        });
      }
    }
    return Array.from(map.values());
  }, [transactions, viewMode, listFilter]);

  const activeCategories =
    txType === 'income' ? INCOME_CATEGORIES : EXPENSE_CATEGORIES;
  const monthBalance = monthIncome - monthExpense;

  return (
    <KeyboardAvoidingView
      style={styles.flex}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        ref={scrollRef}
        style={styles.container}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {/* Web-only compact "Add to Home Screen" shortcut banner (auto-hidden once installed as PWA) */}
        {showInstallBanner && onPressInstallPwa ? (
          <View style={styles.pwaBanner}>
            <Pressable
              style={styles.pwaBannerMain}
              onPress={() => {
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                onPressInstallPwa();
              }}
            >
              <Ionicons
                name="phone-portrait-outline"
                size={16}
                color={Colors.primaryDark}
              />
              <Text style={styles.pwaBannerText} numberOfLines={1}>
                加入主畫面，像原生 App 一樣全螢幕秒開
              </Text>
              <View style={styles.pwaBannerBtn}>
                <Text style={styles.pwaBannerBtnText}>加入主畫面</Text>
              </View>
            </Pressable>
            {onDismissInstallBanner ? (
              <Pressable
                style={styles.pwaBannerClose}
                onPress={() => {
                  Haptics.selectionAsync();
                  onDismissInstallBanner();
                }}
                hitSlop={8}
              >
                <Ionicons name="close" size={16} color={Colors.inkMuted} />
              </Pressable>
            ) : null}
          </View>
        ) : null}

        {/* Top Hero Summary */}
        <View style={styles.heroCard}>
          <View style={styles.heroTopRow}>
            <View>
              <Text style={styles.heroLabel}>本月總支出</Text>
              <Text style={styles.heroAmount}>{formatCurrency(monthExpense)}</Text>
            </View>
            <View style={styles.heroActionsRow}>
              <Pressable
                style={({ pressed }) => [
                  styles.refreshIconBtn,
                  pressed && { opacity: 0.75 },
                ]}
                onPress={handleManualRefresh}
                disabled={refreshing}
                hitSlop={6}
                accessibilityLabel="重新整理與同步"
              >
                {refreshing ? (
                  <ActivityIndicator size="small" color="#5EEAD4" />
                ) : (
                  <Ionicons name="refresh" size={15} color="#CBD5E1" />
                )}
              </Pressable>
              <Pressable
                style={({ pressed }) => [
                  styles.fontIconBtn,
                  fontPreset !== 'normal' && styles.fontIconBtnActive,
                  pressed && { opacity: 0.75 },
                ]}
                onPress={() => {
                  Haptics.selectionAsync();
                  setFontModalVisible(true);
                }}
                hitSlop={6}
                accessibilityLabel="調整字體大小"
              >
                <Text
                  style={[
                    styles.fontIconText,
                    fontPreset !== 'normal' && styles.fontIconTextActive,
                  ]}
                >
                  {fontPreset === 'normal' ? 'Aa' : 'Aa+'}
                </Text>
              </Pressable>
              <Pressable
                style={({ pressed }) => [
                  styles.guideIconBtn,
                  pressed && { opacity: 0.75 },
                ]}
                onPress={() => {
                  Haptics.selectionAsync();
                  onOpenGuide();
                }}
                hitSlop={6}
              >
                <Ionicons name="help-circle-outline" size={15} color="#CBD5E1" />
                <Text style={styles.guideIconText}>導覽</Text>
              </Pressable>
              <Pressable
                style={({ pressed }) => [
                  styles.heroBadge,
                  cloudUserEmail && styles.heroBadgeConnected,
                  pressed && { opacity: 0.8 },
                ]}
                onPress={() => {
                  Haptics.selectionAsync();
                  setCloudModalVisible(true);
                }}
              >
                {cloudUserEmail ? (
                  <View style={styles.heroOnlineDot} />
                ) : (
                  <Ionicons name="cloud-outline" size={14} color="#5EEAD4" />
                )}
                <Text style={styles.heroBadgeText}>
                  {cloudUserEmail ? '雲端已連線' : '登入同步'}
                </Text>
              </Pressable>
            </View>
          </View>

          <View style={styles.heroDivider} />

          <View style={styles.heroStatsRow}>
            <View style={styles.heroStatItem}>
              <Text style={styles.heroStatLabel}>本月收入</Text>
              <Text style={[styles.heroStatValue, { color: '#5EEAD4' }]}>
                +{formatCurrency(monthIncome)}
              </Text>
            </View>
            <View style={styles.heroVerticalDivider} />
            <View style={styles.heroStatItem}>
              <Text style={styles.heroStatLabel}>本月結餘</Text>
              <Text
                style={[
                  styles.heroStatValue,
                  { color: monthBalance >= 0 ? '#F8FAFC' : '#FCA5A5' },
                ]}
              >
                {monthBalance >= 0 ? '+' : ''}
                {formatCurrency(monthBalance)}
              </Text>
            </View>
            <View style={styles.heroVerticalDivider} />
            <View style={styles.heroStatItem}>
              <Text style={styles.heroStatLabel}>今日支出</Text>
              <Text style={styles.heroStatValue}>{formatCurrency(todayTotal)}</Text>
            </View>
          </View>
        </View>

        {/* Mode Toggle: Quick Add vs Full Details List */}
        <View style={styles.modeToggleWrap}>
          <Pressable
            style={[
              styles.modeToggleBtn,
              viewMode === 'add' && styles.modeToggleBtnActive,
            ]}
            onPress={() => {
              Haptics.selectionAsync();
              setViewMode('add');
            }}
          >
            <Ionicons
              name="flash-outline"
              size={15}
              color={viewMode === 'add' ? Colors.primary : Colors.inkSecondary}
            />
            <Text
              style={[
                styles.modeToggleText,
                viewMode === 'add' && styles.modeToggleTextActive,
              ]}
            >
              快速記帳
            </Text>
          </Pressable>
          <Pressable
            style={[
              styles.modeToggleBtn,
              viewMode === 'list' && styles.modeToggleBtnActive,
            ]}
            onPress={() => {
              Haptics.selectionAsync();
              setViewMode('list');
            }}
          >
            <Ionicons
              name="list-outline"
              size={15}
              color={viewMode === 'list' ? Colors.primary : Colors.inkSecondary}
            />
            <Text
              style={[
                styles.modeToggleText,
                viewMode === 'list' && styles.modeToggleTextActive,
              ]}
            >
              消費明細 ({transactions.length})
            </Text>
          </Pressable>
        </View>

        {/* Feedback Toast */}
        {toast ? (
          <View style={styles.toast}>
            <Ionicons name="checkmark-circle" size={18} color={Colors.primary} />
            <Text style={styles.toastText}>{toast}</Text>
          </View>
        ) : null}

        {/* 3-Second Quick Input Card (hidden in full Details view) */}
        {viewMode === 'add' ? (
        <>
        {/* One-liner / Voice Quick Capture */}
        <View style={styles.phraseCard}>
          <View style={styles.phraseInputRow}>
            <Ionicons
              name="sparkles"
              size={16}
              color={Colors.primary}
              style={{ marginRight: 6 }}
            />
            <TextInput
              ref={phraseInputRef}
              style={styles.phraseInput}
              value={phraseText}
              onChangeText={(t) => {
                setPhraseText(t);
                if (voiceHint) setVoiceHint(null);
              }}
              placeholder="一句話秒記：7-11 拿鐵 55、昨天計程車 230"
              placeholderTextColor={Colors.inkMuted}
              returnKeyType="done"
              onSubmitEditing={handleQuickPhraseSubmit}
            />
            {phraseText.length > 0 ? (
              <Pressable
                style={styles.phraseClearBtn}
                onPress={() => setPhraseText('')}
                hitSlop={8}
              >
                <Ionicons name="close-circle" size={18} color={Colors.inkMuted} />
              </Pressable>
            ) : null}
            <Pressable
              style={({ pressed }) => [
                styles.voiceBtn,
                isListening && styles.voiceBtnActive,
                pressed && { opacity: 0.8 },
              ]}
              onPress={handleToggleVoice}
              hitSlop={6}
            >
              <Ionicons
                name={isListening ? 'stop' : 'mic-outline'}
                size={16}
                color={isListening ? '#FFFFFF' : Colors.primary}
              />
              <Text
                style={[
                  styles.voiceBtnLabel,
                  isListening && { color: '#FFFFFF' },
                ]}
              >
                {isListening ? '停止' : '語音'}
              </Text>
            </Pressable>
          </View>

          {isListening ? (
            <Text style={styles.listeningHint}>
              正在聆聽... 請直接說「牛肉麵 180」，說完自動辨識（或點右側停止）
            </Text>
          ) : voiceHint ? (
            <Text style={styles.voiceHintText}>{voiceHint}</Text>
          ) : null}

          {parsedPhrase ? (
            <View style={styles.phrasePreviewRow}>
              <View style={styles.phrasePreviewInfo}>
                <View
                  style={[
                    styles.phraseCatPill,
                    {
                      backgroundColor: getCategoryConfig(parsedPhrase.category)
                        .bgColor,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.phraseCatPillText,
                      {
                        color: getCategoryConfig(parsedPhrase.category).color,
                      },
                    ]}
                  >
                    {getCategoryConfig(parsedPhrase.category).label}
                  </Text>
                </View>
                <Text style={styles.phrasePreviewNote} numberOfLines={1}>
                  {parsedPhrase.note} · {parsedPhrase.dateLabel}
                </Text>
                <Text
                  style={[
                    styles.phrasePreviewAmount,
                    parsedPhrase.txType === 'income' && { color: Colors.success },
                  ]}
                >
                  {parsedPhrase.txType === 'income' ? '+' : ''}
                  {formatCurrency(parsedPhrase.amount)}
                </Text>
              </View>
              <Pressable
                style={({ pressed }) => [
                  styles.phraseSubmitBtn,
                  pressed && { opacity: 0.85 },
                ]}
                onPress={handleQuickPhraseSubmit}
                disabled={submitting}
              >
                <Text style={styles.phraseSubmitText}>秒記</Text>
              </Pressable>
            </View>
          ) : null}
        </View>

        <View style={styles.inputCard}>
          <View style={styles.cardHeaderRow}>
            <View style={styles.typeToggleWrap}>
              <Pressable
                style={[
                  styles.typeToggleBtn,
                  txType === 'expense' && styles.typeToggleBtnExpense,
                ]}
                onPress={() => handleSwitchType('expense')}
              >
                <Text
                  style={[
                    styles.typeToggleText,
                    txType === 'expense' && styles.typeToggleTextActive,
                  ]}
                >
                  支出
                </Text>
              </Pressable>
              <Pressable
                style={[
                  styles.typeToggleBtn,
                  txType === 'income' && styles.typeToggleBtnIncome,
                ]}
                onPress={() => handleSwitchType('income')}
              >
                <Text
                  style={[
                    styles.typeToggleText,
                    txType === 'income' && styles.typeToggleTextActive,
                  ]}
                >
                  收入
                </Text>
              </Pressable>
            </View>
            {amountText.length > 0 ? (
              <Pressable
                onPress={() => {
                  Haptics.selectionAsync();
                  setAmountText('');
                }}
                hitSlop={10}
              >
                <Text style={styles.clearBtnText}>清除金額</Text>
              </Pressable>
            ) : (
              <Text style={styles.cardHint}>
                {txType === 'income' ? '記錄薪資 / 獎金 / 股息' : '3 秒快速記帳'}
              </Text>
            )}
          </View>

          {/* Amount Row */}
          <View style={styles.amountInputBox}>
            <Text style={styles.currencyPrefix}>NT$</Text>
            <TextInput
              style={styles.amountInput}
              value={amountText}
              onChangeText={(text) => setAmountText(text.replace(/[^0-9]/g, ''))}
              placeholder="0"
              placeholderTextColor={Colors.inkMuted}
              keyboardType="number-pad"
              returnKeyType="done"
              maxLength={8}
            />
          </View>

          {/* Quick Amount Chips */}
          <View style={styles.chipsRow}>
            {QUICK_AMOUNTS.map((val) => (
              <Pressable
                key={val}
                style={({ pressed }) => [
                  styles.amountChip,
                  pressed && styles.amountChipPressed,
                ]}
                onPress={() => handleQuickAmount(val)}
              >
                <Text style={styles.amountChipText}>+{val}</Text>
              </Pressable>
            ))}
          </View>

          {/* Category Grid */}
          <View style={styles.categoryGrid}>
            {activeCategories.map((cat) => {
              const isSelected = selectedCategory === cat.key;
              return (
                <Pressable
                  key={cat.key}
                  style={[
                    styles.categoryItem,
                    txType === 'income' && styles.categoryItemIncome,
                    isSelected && {
                      backgroundColor: cat.bgColor,
                      borderColor: cat.color,
                    },
                  ]}
                  onPress={() => handleSelectCategory(cat.key)}
                >
                  <Ionicons
                    name={cat.icon as keyof typeof Ionicons.glyphMap}
                    size={20}
                    color={isSelected ? cat.color : Colors.inkSecondary}
                  />
                  <Text
                    style={[
                      styles.categoryLabel,
                      isSelected && { color: cat.color, fontWeight: '700' },
                    ]}
                  >
                    {cat.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          {/* Quick Date Selector (Today / Yesterday / Day Before / Custom) */}
          <View style={styles.dateRow}>
            <Ionicons
              name="calendar-outline"
              size={15}
              color={dateMode === 'today' ? Colors.inkMuted : Colors.primary}
            />
            {(
              [
                { key: 'today', label: '今天' },
                { key: 'yesterday', label: '昨天' },
                { key: 'dayBefore', label: '前天' },
                { key: 'custom', label: '自訂' },
              ] as const
            ).map((opt) => {
              const active = dateMode === opt.key;
              return (
                <Pressable
                  key={opt.key}
                  style={[
                    styles.dateChip,
                    active && styles.dateChipActive,
                  ]}
                  onPress={() => {
                    Haptics.selectionAsync();
                    setDateMode(opt.key);
                  }}
                >
                  <Text
                    style={[
                      styles.dateChipText,
                      active && styles.dateChipTextActive,
                    ]}
                  >
                    {opt.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          {dateMode === 'custom' ? (
            <View style={styles.customDateRow}>
              <Pressable
                style={styles.customDateArrow}
                onPress={() => shiftCustomDate(-1)}
              >
                <Ionicons name="chevron-back" size={16} color={Colors.ink} />
              </Pressable>
              <TextInput
                style={styles.customDateInput}
                value={customDateText}
                onChangeText={setCustomDateText}
                placeholder="YYYY-MM-DD"
                placeholderTextColor={Colors.inkMuted}
                maxLength={10}
              />
              <Pressable
                style={styles.customDateArrow}
                onPress={() => shiftCustomDate(1)}
              >
                <Ionicons name="chevron-forward" size={16} color={Colors.ink} />
              </Pressable>
            </View>
          ) : dateMode !== 'today' ? (
            <Text style={styles.backfillHint}>
              補記日期：{resolvedDateString}（{formatDateGroupLabel(resolvedDateString)}）
            </Text>
          ) : null}

          {/* Note Input + Submit */}
          <View style={styles.bottomActionRow}>
            <TextInput
              style={styles.noteInput}
              value={note}
              onChangeText={setNote}
              placeholder={
                txType === 'income'
                  ? '備註（選填，例：12月薪資、00878配息）'
                  : '備註（選填，例：便當、台電電費、停車）'
              }
              placeholderTextColor={Colors.inkMuted}
              returnKeyType="done"
              onSubmitEditing={handleSubmit}
            />
            <Pressable
              style={({ pressed }) => [
                styles.submitButton,
                txType === 'income' && { backgroundColor: Colors.success },
                pressed && styles.submitButtonPressed,
                submitting && styles.submitButtonDisabled,
              ]}
              onPress={handleSubmit}
              disabled={submitting}
            >
              <Ionicons name="checkmark" size={20} color="#FFFFFF" />
              <Text style={styles.submitButtonText}>
                {txType === 'income' ? '記收入' : '記一筆'}
              </Text>
            </Pressable>
          </View>
        </View>
        </>
        ) : (
          <View style={styles.filterRow}>
            {(
              [
                { key: 'all', label: '全部明細' },
                { key: 'expense', label: '只看支出' },
                { key: 'income', label: '只看收入' },
              ] as const
            ).map((opt) => (
              <Pressable
                key={opt.key}
                style={[
                  styles.filterChip,
                  listFilter === opt.key && styles.filterChipActive,
                ]}
                onPress={() => {
                  Haptics.selectionAsync();
                  setListFilter(opt.key);
                }}
              >
                <Text
                  style={[
                    styles.filterChipText,
                    listFilter === opt.key && styles.filterChipTextActive,
                  ]}
                >
                  {opt.label}
                </Text>
              </Pressable>
            ))}
          </View>
        )}

        {/* Recent Transactions Section */}
        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>最近消費紀錄</Text>
          <Text style={styles.sectionSub}>{transactions.length} 筆</Text>
        </View>

        {groupedTransactions.length === 0 ? (
          <View style={styles.emptyCard}>
            <Ionicons name="receipt-outline" size={38} color={Colors.inkMuted} />
            <Text style={styles.emptyTitle}>還沒有記帳紀錄</Text>
            <Text style={styles.emptyDesc}>
              點下方任一句範例試試自動解析（僅預覽、不會自動存檔）：
            </Text>
            <View style={styles.samplePillRow}>
              {['7-11 拿鐵 55', '昨天牛肉麵 180', '12月10號買菜 500'].map(
                (sample) => (
                  <Pressable
                    key={sample}
                    style={({ pressed }) => [
                      styles.samplePill,
                      pressed && { opacity: 0.75 },
                    ]}
                    onPress={() => handleTrySamplePhrase(sample)}
                  >
                    <Ionicons
                      name="sparkles-outline"
                      size={13}
                      color={Colors.primary}
                    />
                    <Text style={styles.samplePillText}>{sample}</Text>
                  </Pressable>
                )
              )}
            </View>
            <Pressable
              style={({ pressed }) => [
                styles.demoBtn,
                pressed && { opacity: 0.8 },
              ]}
              onPress={() => {
                Haptics.selectionAsync();
                onOpenGuide();
              }}
            >
              <Ionicons
                name="help-circle-outline"
                size={16}
                color={Colors.primary}
              />
              <Text style={styles.demoBtnText}>看 30 秒重點功能導覽</Text>
            </Pressable>
          </View>
        ) : (
          groupedTransactions.map((group) => (
            <View key={group.date} style={styles.dateGroup}>
              <View style={styles.dateGroupHeader}>
                <Text style={styles.dateGroupLabel}>
                  {formatDateGroupLabel(group.date)}
                </Text>
                <Text style={styles.dateGroupTotal}>
                  {group.incomeTotal > 0
                    ? `收 +${formatCurrency(group.incomeTotal)}${
                        group.expenseTotal > 0 ? ' · ' : ''
                      }`
                    : ''}
                  {group.expenseTotal > 0
                    ? `支 ${formatCurrency(group.expenseTotal)}`
                    : ''}
                </Text>
              </View>

              <View style={styles.txListCard}>
                {group.items.map((tx, idx) => {
                  const cat = getCategoryConfig(tx.category);
                  const isLast = idx === group.items.length - 1;
                  return (
                    <Pressable
                      key={tx.id}
                      style={({ pressed }) => [
                        styles.txRow,
                        !isLast && styles.txRowBorder,
                        pressed && styles.txRowPressed,
                      ]}
                      onLongPress={() => handleDelete(tx)}
                    >
                      <View
                        style={[
                          styles.txIconCircle,
                          { backgroundColor: cat.bgColor },
                        ]}
                      >
                        <Ionicons
                          name={cat.icon as keyof typeof Ionicons.glyphMap}
                          size={18}
                          color={cat.color}
                        />
                      </View>

                      <View style={styles.txInfo}>
                        <Text style={styles.txTitle} numberOfLines={1}>
                          {tx.note || cat.label}
                        </Text>
                        <Text style={styles.txMeta}>
                          {cat.label} · {formatTimeShort(tx.created_at)}
                          {tx.source && tx.source !== 'manual'
                            ? ` · ${tx.source}`
                            : ''}
                        </Text>
                      </View>

                      <Text
                        style={[
                          styles.txAmount,
                          tx.type === 'income' && { color: Colors.success },
                        ]}
                      >
                        {tx.type === 'income' ? '+' : '-'}
                        {formatCurrency(tx.amount)}
                      </Text>

                      <Pressable
                        style={styles.deleteIconBtn}
                        onPress={() => handleDelete(tx)}
                        hitSlop={8}
                      >
                        <Ionicons
                          name="trash-outline"
                          size={16}
                          color={Colors.inkMuted}
                        />
                      </Pressable>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          ))
        )}
      </ScrollView>

      {/* Font Size (Senior-Friendly) Quick Modal */}
      <FontSizeModal
        visible={fontModalVisible}
        onClose={() => setFontModalVisible(false)}
      />

      {/* Cloud Login & Sync Modal */}
      <Modal
        visible={cloudModalVisible}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setCloudModalVisible(false)}
      >
        <View style={styles.cloudModalWrap}>
          <View style={styles.cloudModalHeader}>
            <Text style={styles.cloudModalTitle}>雲端帳號與同步</Text>
            <Pressable
              onPress={() => setCloudModalVisible(false)}
              hitSlop={12}
            >
              <Text style={styles.cloudModalClose}>完成</Text>
            </Pressable>
          </View>
          <ScrollView
            style={styles.cloudModalScroll}
            contentContainerStyle={styles.cloudModalContent}
            keyboardShouldPersistTaps="handled"
          >
            <CloudAccountCard
              defaultExpanded
              onDataRestored={() => {
                onDataChanged();
                setCloudModalVisible(false);
              }}
            />
          </ScrollView>
        </View>
      </Modal>
    </KeyboardAvoidingView>
  );
};

const styles = StyleSheet.create({
  flex: { flex: 1, minHeight: 0 },
  container: {
    flex: 1,
    minHeight: 0,
    backgroundColor: Colors.background,
  },
  content: {
    padding: 16,
    paddingBottom: 40,
  },
  modeToggleWrap: {
    flexDirection: 'row',
    backgroundColor: Colors.surfaceMuted,
    borderRadius: 14,
    padding: 4,
    marginBottom: 12,
  },
  modeToggleBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 9,
    borderRadius: 10,
  },
  modeToggleBtnActive: {
    backgroundColor: Colors.surface,
    ...Shadows.card,
  },
  modeToggleText: {
    fontSize: 13,
    fontWeight: '600',
    color: Colors.inkSecondary,
  },
  modeToggleTextActive: {
    color: Colors.primary,
    fontWeight: '700',
  },
  filterRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 12,
  },
  filterChip: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  filterChipActive: {
    backgroundColor: Colors.primary,
    borderColor: Colors.primary,
  },
  filterChipText: {
    fontSize: 12,
    fontWeight: '700',
    color: Colors.inkSecondary,
  },
  filterChipTextActive: {
    color: '#FFFFFF',
  },
  heroCard: {
    backgroundColor: Colors.cardDark,
    borderRadius: 20,
    padding: 20,
    marginBottom: 14,
    ...Shadows.floating,
  },
  heroTopRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 10,
  },
  fontIconBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Colors.cardDarkSecondary,
    borderWidth: 1,
    borderColor: '#334155',
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderRadius: 999,
  },
  fontIconBtnActive: {
    borderColor: '#5EEAD4',
    backgroundColor: 'rgba(94, 234, 212, 0.16)',
  },
  fontIconText: {
    color: '#CBD5E1',
    fontSize: 12,
    fontWeight: '800',
  },
  fontIconTextActive: {
    color: '#5EEAD4',
  },
  heroLabel: {
    color: '#94A3B8',
    fontSize: 13,
    fontWeight: '500',
    marginBottom: 4,
  },
  heroAmount: {
    color: '#FFFFFF',
    fontSize: 30,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  heroBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: Colors.cardDarkSecondary,
    borderWidth: 1,
    borderColor: '#334155',
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
  },
  heroBadgeConnected: {
    borderColor: '#0D9488',
  },
  heroOnlineDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: '#34D399',
  },
  heroBadgeText: {
    color: '#5EEAD4',
    fontSize: 12,
    fontWeight: '700',
  },
  cloudModalWrap: {
    flex: 1,
    backgroundColor: Colors.background,
  },
  cloudModalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 18,
    paddingVertical: 14,
    backgroundColor: Colors.surface,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: Colors.border,
  },
  cloudModalTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: Colors.ink,
  },
  cloudModalClose: {
    fontSize: 15,
    fontWeight: '700',
    color: Colors.primary,
  },
  cloudModalScroll: {
    flex: 1,
  },
  cloudModalContent: {
    padding: 16,
  },
  heroDivider: {
    height: 1,
    backgroundColor: '#1E293B',
    marginVertical: 14,
  },
  heroStatsRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  heroStatItem: {
    flex: 1,
  },
  heroVerticalDivider: {
    width: 1,
    height: 28,
    backgroundColor: '#1E293B',
    marginHorizontal: 14,
  },
  heroStatLabel: {
    color: '#94A3B8',
    fontSize: 12,
    marginBottom: 2,
  },
  heroStatValue: {
    color: '#F8FAFC',
    fontSize: 14,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  typeToggleWrap: {
    flexDirection: 'row',
    backgroundColor: Colors.surfaceMuted,
    borderRadius: 10,
    padding: 3,
  },
  typeToggleBtn: {
    paddingHorizontal: 14,
    paddingVertical: 5,
    borderRadius: 8,
  },
  typeToggleBtnExpense: {
    backgroundColor: Colors.cardDark,
  },
  typeToggleBtnIncome: {
    backgroundColor: Colors.success,
  },
  typeToggleText: {
    fontSize: 13,
    fontWeight: '700',
    color: Colors.inkSecondary,
  },
  typeToggleTextActive: {
    color: '#FFFFFF',
  },
  toast: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: Colors.primaryLight,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    marginBottom: 12,
  },
  toastText: {
    color: Colors.primaryDark,
    fontSize: 13,
    fontWeight: '600',
    flex: 1,
  },
  inputCard: {
    backgroundColor: Colors.surface,
    borderRadius: 20,
    padding: 16,
    marginBottom: 20,
    ...Shadows.card,
  },
  cardHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: Colors.ink,
  },
  cardHint: {
    fontSize: 12,
    color: Colors.inkMuted,
  },
  clearBtnText: {
    fontSize: 13,
    fontWeight: '600',
    color: Colors.danger,
  },
  amountInputBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Colors.background,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 10,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  currencyPrefix: {
    fontSize: 20,
    fontWeight: '700',
    color: Colors.inkSecondary,
    marginRight: 8,
  },
  amountInput: {
    flex: 1,
    fontSize: 32,
    fontWeight: '800',
    color: Colors.ink,
    padding: 0,
    fontVariant: ['tabular-nums'],
  },
  chipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 14,
  },
  amountChip: {
    backgroundColor: Colors.surfaceMuted,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
  },
  amountChipPressed: {
    backgroundColor: Colors.primaryLight,
  },
  amountChipText: {
    fontSize: 13,
    fontWeight: '600',
    color: Colors.inkSecondary,
    fontVariant: ['tabular-nums'],
  },
  categoryGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 14,
  },
  categoryItem: {
    width: '23%',
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 9,
    borderRadius: 12,
    backgroundColor: Colors.background,
    borderWidth: 1.5,
    borderColor: 'transparent',
    gap: 4,
  },
  categoryItemIncome: {
    width: '31%',
  },
  dateRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 10,
  },
  dateChip: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: Colors.background,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  dateChipActive: {
    backgroundColor: Colors.primaryLight,
    borderColor: Colors.primary,
  },
  dateChipText: {
    fontSize: 12,
    fontWeight: '600',
    color: Colors.inkSecondary,
  },
  dateChipTextActive: {
    color: Colors.primaryDark,
    fontWeight: '700',
  },
  customDateRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 10,
  },
  customDateArrow: {
    padding: 9,
    borderRadius: 10,
    backgroundColor: Colors.surfaceMuted,
  },
  customDateInput: {
    flex: 1,
    backgroundColor: Colors.background,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: Colors.border,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: 14,
    fontWeight: '600',
    color: Colors.ink,
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
  },
  backfillHint: {
    fontSize: 12,
    fontWeight: '600',
    color: Colors.primaryDark,
    marginBottom: 8,
    paddingHorizontal: 2,
  },
  categoryLabel: {
    fontSize: 12,
    fontWeight: '500',
    color: Colors.inkSecondary,
  },
  bottomActionRow: {
    flexDirection: 'row',
    gap: 10,
    alignItems: 'center',
  },
  noteInput: {
    flex: 1,
    backgroundColor: Colors.background,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 12,
    fontSize: 14,
    color: Colors.ink,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  submitButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    backgroundColor: Colors.primary,
    paddingHorizontal: 18,
    paddingVertical: 12,
    borderRadius: 12,
  },
  submitButtonPressed: {
    backgroundColor: Colors.primaryDark,
  },
  submitButtonDisabled: {
    opacity: 0.6,
  },
  submitButtonText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    marginBottom: 10,
    paddingHorizontal: 2,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: Colors.ink,
  },
  sectionSub: {
    fontSize: 13,
    color: Colors.inkMuted,
  },
  emptyCard: {
    backgroundColor: Colors.surface,
    borderRadius: 18,
    padding: 28,
    alignItems: 'center',
    ...Shadows.card,
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: Colors.ink,
    marginTop: 10,
  },
  emptyDesc: {
    fontSize: 13,
    color: Colors.inkSecondary,
    textAlign: 'center',
    marginTop: 6,
    lineHeight: 20,
  },
  demoBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 16,
    backgroundColor: Colors.primaryLight,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 999,
  },
  demoBtnText: {
    color: Colors.primaryDark,
    fontSize: 14,
    fontWeight: '700',
  },
  dateGroup: {
    marginBottom: 14,
  },
  dateGroupHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
    paddingHorizontal: 4,
  },
  dateGroupLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: Colors.inkSecondary,
  },
  dateGroupTotal: {
    fontSize: 12,
    fontWeight: '600',
    color: Colors.inkMuted,
    fontVariant: ['tabular-nums'],
  },
  txListCard: {
    backgroundColor: Colors.surface,
    borderRadius: 16,
    overflow: 'hidden',
    ...Shadows.card,
  },
  txRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  txRowBorder: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: Colors.border,
  },
  txRowPressed: {
    backgroundColor: Colors.background,
  },
  txIconCircle: {
    width: 38,
    height: 38,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  txInfo: {
    flex: 1,
    marginRight: 8,
  },
  txTitle: {
    fontSize: 15,
    fontWeight: '600',
    color: Colors.ink,
  },
  txMeta: {
    fontSize: 12,
    color: Colors.inkMuted,
    marginTop: 2,
  },
  txAmount: {
    fontSize: 15,
    fontWeight: '700',
    color: Colors.ink,
    fontVariant: ['tabular-nums'],
    marginRight: 8,
  },
  deleteIconBtn: {
    padding: 4,
  },
  phraseCard: {
    backgroundColor: Colors.surface,
    borderRadius: 16,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#CCFBF1',
    ...Shadows.card,
  },
  phraseInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  phraseInput: {
    flex: 1,
    fontSize: 14,
    color: Colors.ink,
    paddingVertical: 6,
  },
  phraseClearBtn: {
    paddingHorizontal: 4,
  },
  voiceBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    paddingHorizontal: 10,
    height: 34,
    borderRadius: 10,
    backgroundColor: Colors.primaryLight,
    marginLeft: 6,
  },
  voiceBtnLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: Colors.primary,
  },
  voiceBtnActive: {
    backgroundColor: Colors.danger,
  },
  listeningHint: {
    fontSize: 11,
    color: Colors.danger,
    fontWeight: '600',
    marginTop: 6,
    paddingLeft: 2,
  },
  voiceHintText: {
    fontSize: 11,
    color: Colors.primaryDark,
    fontWeight: '600',
    marginTop: 6,
    paddingLeft: 2,
  },
  heroActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  refreshIconBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  guideIconBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.16)',
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 999,
  },
  guideIconText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#E2E8F0',
  },
  pwaBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F0FDFA',
    borderWidth: 1,
    borderColor: '#99F6E4',
    borderRadius: 14,
    paddingLeft: 11,
    paddingRight: 6,
    paddingVertical: 8,
    marginBottom: 10,
  },
  pwaBannerMain: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  pwaBannerText: {
    flex: 1,
    fontSize: 12,
    fontWeight: '700',
    color: '#115E59',
  },
  pwaBannerBtn: {
    backgroundColor: Colors.primary,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  pwaBannerBtnText: {
    fontSize: 11.5,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  pwaBannerClose: {
    padding: 5,
    marginLeft: 2,
  },
  phrasePreviewRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 8,
    paddingTop: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: Colors.border,
    gap: 8,
  },
  phrasePreviewInfo: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  phraseCatPill: {
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 6,
  },
  phraseCatPillText: {
    fontSize: 11,
    fontWeight: '700',
  },
  phrasePreviewNote: {
    flex: 1,
    fontSize: 12,
    color: Colors.inkSecondary,
    fontWeight: '600',
  },
  phrasePreviewAmount: {
    fontSize: 13,
    fontWeight: '800',
    color: Colors.ink,
    fontVariant: ['tabular-nums'],
  },
  phraseSubmitBtn: {
    backgroundColor: Colors.primary,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 9,
  },
  phraseSubmitText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  samplePillRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 8,
    marginBottom: 14,
  },
  samplePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: Colors.background,
    borderWidth: 1,
    borderColor: Colors.border,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
  },
  samplePillText: {
    fontSize: 12,
    fontWeight: '600',
    color: Colors.ink,
  },
});
