import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { getCategoryConfig } from '../constants/categories';
import {
  clearAllData,
  getCategorySummaryForMonth,
  getDailyTotalsSince,
  getMonthTotal,
  getMonthlyBudget,
  getMonthlyDcaTotal,
  getMonthlyDividendAverage,
  getMonthlyFixedIncomeTotal,
  getMonthlyLoanTotal,
  getMonthlySubscriptionEquivalent,
  getTableCounts,
  getTransactionsForMonth,
  setMonthlyBudget,
} from '../db/database';
import { Colors, Shadows, formatCurrency } from '../theme';
import { CategorySummary, DailyTotal, Transaction } from '../types';
import {
  exportAndShareBackup,
  pickBackupFile,
  restoreBackupAndReschedule,
} from '../utils/backup';
import {
  formatTimeShort,
  formatYearMonthLabel,
  getLast7DaysStrings,
  getYearMonthString,
  shiftYearMonth,
} from '../utils/date';
import { CloudAccountCard } from './CloudAccountCard';
import { FontSizeSettingsCard } from './FontSizeControl';
import { ImportTab } from './ImportTab';

interface StatsTabProps {
  dataVersion: number;
  onDataChanged: () => void;
  onSimulateDeepLink: (url: string) => Promise<void>;
  onOpenGuide: () => void;
  openImportTrigger?: number;
}

export const StatsTab: React.FC<StatsTabProps> = ({
  dataVersion,
  onDataChanged,
  onSimulateDeepLink,
  onOpenGuide,
  openImportTrigger = 0,
}) => {
  const [selectedYM, setSelectedYM] = useState(getYearMonthString());
  const [monthTotal, setMonthTotal] = useState(0);
  const [monthIncome, setMonthIncome] = useState(0);
  const [budget, setBudget] = useState(20000);
  const [monthlySubs, setMonthlySubs] = useState(0);
  const [monthlyLoans, setMonthlyLoans] = useState(0);
  const [monthlyDca, setMonthlyDca] = useState(0);
  const [monthlyDividends, setMonthlyDividends] = useState(0);
  const [monthlyFixedIncome, setMonthlyFixedIncome] = useState(0);
  const [categorySummary, setCategorySummary] = useState<CategorySummary[]>([]);
  const [monthTransactions, setMonthTransactions] = useState<Transaction[]>([]);
  const [expandedCategory, setExpandedCategory] = useState<string | null>(null);
  const [dailyTotals, setDailyTotals] = useState<DailyTotal[]>([]);
  const [counts, setCounts] = useState({
    transactions: 0,
    subscriptions: 0,
    loans: 0,
    dividends: 0,
    dcaPlans: 0,
  });

  const [budgetModalVisible, setBudgetModalVisible] = useState(false);
  const [budgetInput, setBudgetInput] = useState('');
  const [backupBusy, setBackupBusy] = useState(false);
  const [importModalVisible, setImportModalVisible] = useState(false);

  useEffect(() => {
    if (openImportTrigger > 0) {
      setImportModalVisible(true);
    }
  }, [openImportTrigger]);

  const last7Days = useMemo(() => getLast7DaysStrings(), [dataVersion]);

  const loadData = useCallback(async () => {
    const startDay = last7Days[0];
    const [
      mTotal,
      mIncome,
      mBudget,
      mSubs,
      mLoans,
      mDca,
      mDivs,
      mFixedInc,
      catRows,
      monthTxRows,
      dailyRows,
      tableCounts,
    ] = await Promise.all([
      getMonthTotal(selectedYM, 'expense'),
      getMonthTotal(selectedYM, 'income'),
      getMonthlyBudget(),
      getMonthlySubscriptionEquivalent(),
      getMonthlyLoanTotal(),
      getMonthlyDcaTotal(),
      getMonthlyDividendAverage(),
      getMonthlyFixedIncomeTotal(),
      getCategorySummaryForMonth(selectedYM, 'expense'),
      getTransactionsForMonth(selectedYM),
      getDailyTotalsSince(startDay),
      getTableCounts(),
    ]);
    setMonthTotal(mTotal);
    setMonthIncome(mIncome);
    setBudget(mBudget);
    setMonthlySubs(mSubs);
    setMonthlyLoans(mLoans);
    setMonthlyDca(mDca);
    setMonthlyDividends(mDivs);
    setMonthlyFixedIncome(mFixedInc);
    setCategorySummary(catRows);
    setMonthTransactions(monthTxRows);
    setDailyTotals(dailyRows);
    setCounts(tableCounts);
  }, [selectedYM, last7Days]);

  useEffect(() => {
    loadData();
  }, [loadData, dataVersion]);

  const budgetRatio = budget > 0 ? monthTotal / budget : 0;
  const clampedRatio = Math.min(budgetRatio, 1);
  const remaining = budget - monthTotal;
  const barColor =
    budgetRatio >= 1
      ? Colors.danger
      : budgetRatio >= 0.8
        ? Colors.warning
        : Colors.primary;

  const chartData = useMemo(() => {
    const map = new Map(dailyTotals.map((d) => [d.day, d.total]));
    const series = last7Days.map((day) => ({
      day,
      label: `${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))}`,
      total: map.get(day) ?? 0,
    }));
    const maxVal = Math.max(...series.map((s) => s.total), 100);
    return { series, maxVal };
  }, [dailyTotals, last7Days]);

  const openBudgetModal = () => {
    Haptics.selectionAsync();
    setBudgetInput(String(budget));
    setBudgetModalVisible(true);
  };

  const handleSaveBudget = async () => {
    const parsed = Number(budgetInput);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      Alert.alert('請輸入有效預算金額');
      return;
    }
    await setMonthlyBudget(parsed);
    await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    setBudgetModalVisible(false);
    onDataChanged();
  };

  const handleExportBackup = async () => {
    setBackupBusy(true);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    try {
      await exportAndShareBackup();
    } catch (err) {
      Alert.alert('備份匯出失敗', String(err));
    } finally {
      setBackupBusy(false);
    }
  };

  const handleRestoreBackup = async () => {
    setBackupBusy(true);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    try {
      const picked = await pickBackupFile();
      if (!picked) return;

      const d = picked.payload.data;
      Alert.alert(
        '確定從備份檔還原？',
        `檔案：${picked.filename}\n匯出時間：${picked.payload.exportedAt.slice(0, 16).replace('T', ' ')}\n\n將還原：\n• 記帳 ${d.transactions.length} 筆\n• 訂閱 ${d.subscriptions.length} 筆\n• 貸款 ${d.loans.length} 筆\n• 股息 ${d.stock_dividends.length} 筆\n\n⚠️ 這會覆蓋目前手機上的資料`,
        [
          { text: '取消', style: 'cancel' },
          {
            text: '確定還原',
            style: 'destructive',
            onPress: async () => {
              try {
                const res = await restoreBackupAndReschedule(picked.payload);
                await Haptics.notificationAsync(
                  Haptics.NotificationFeedbackType.Success
                );
                onDataChanged();
                Alert.alert(
                  '還原完成',
                  `已成功還原記帳 ${res.transactions} 筆、訂閱 ${res.subscriptions} 筆、貸款 ${res.loans} 筆、股息 ${res.dividends} 筆！`
                );
              } catch (err) {
                Alert.alert('還原失敗', String(err));
              }
            },
          },
        ]
      );
    } catch (err) {
      Alert.alert('讀取備份檔失敗', String(err));
    } finally {
      setBackupBusy(false);
    }
  };

  const handleClearAll = () => {
    Alert.alert(
      '清空所有資料？',
      '會刪除 SQLite 中的所有記帳與訂閱紀錄，此操作無法復原。',
      [
        { text: '取消', style: 'cancel' },
        {
          text: '確定清空',
          style: 'destructive',
          onPress: async () => {
            await clearAllData();
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
            onDataChanged();
          },
        },
      ]
    );
  };

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}
    >
      {/* Month Selector */}
      <View style={styles.monthBar}>
        <Pressable
          style={styles.monthArrowBtn}
          onPress={() => {
            Haptics.selectionAsync();
            setSelectedYM((prev) => shiftYearMonth(prev, -1));
          }}
        >
          <Ionicons name="chevron-back" size={20} color={Colors.ink} />
        </Pressable>
        <Text style={styles.monthTitle}>{formatYearMonthLabel(selectedYM)}</Text>
        <Pressable
          style={styles.monthArrowBtn}
          onPress={() => {
            Haptics.selectionAsync();
            setSelectedYM((prev) => shiftYearMonth(prev, 1));
          }}
        >
          <Ionicons name="chevron-forward" size={20} color={Colors.ink} />
        </Pressable>
      </View>

      {/* Monthly Income vs Expense Summary */}
      <View style={styles.balanceCard}>
        <View style={styles.balanceCol}>
          <Text style={styles.balanceLabel}>本月收入</Text>
          <Text style={[styles.balanceValue, { color: Colors.success }]}>
            +{formatCurrency(monthIncome)}
          </Text>
        </View>
        <View style={styles.balanceDivider} />
        <View style={styles.balanceCol}>
          <Text style={styles.balanceLabel}>本月支出</Text>
          <Text style={styles.balanceValue}>-{formatCurrency(monthTotal)}</Text>
        </View>
        <View style={styles.balanceDivider} />
        <View style={styles.balanceCol}>
          <Text style={styles.balanceLabel}>本月結餘</Text>
          <Text
            style={[
              styles.balanceValue,
              {
                color:
                  monthIncome - monthTotal >= 0 ? Colors.primary : Colors.danger,
              },
            ]}
          >
            {monthIncome - monthTotal >= 0 ? '+' : ''}
            {formatCurrency(monthIncome - monthTotal)}
          </Text>
        </View>
      </View>

      {/* Budget Progress Card */}
      <View style={styles.card}>
        <View style={styles.cardHeaderRow}>
          <Text style={styles.cardTitle}>本月預算進度</Text>
          <Pressable onPress={openBudgetModal} hitSlop={8}>
            <Text style={styles.linkText}>調整預算</Text>
          </Pressable>
        </View>

        <View style={styles.budgetMainRow}>
          <Text style={styles.budgetSpent}>{formatCurrency(monthTotal)}</Text>
          <Text style={styles.budgetTarget}>/ {formatCurrency(budget)}</Text>
        </View>

        <View style={styles.progressTrack}>
          <View
            style={[
              styles.progressFill,
              {
                width: `${Math.round(clampedRatio * 100)}%`,
                backgroundColor: barColor,
              },
            ]}
          />
        </View>

        <View style={styles.budgetFooterRow}>
          <Text
            style={[
              styles.budgetStatusText,
              { color: remaining < 0 ? Colors.danger : Colors.inkSecondary },
            ]}
          >
            {remaining >= 0
              ? `剩餘可用 ${formatCurrency(remaining)}`
              : `已超出預算 ${formatCurrency(Math.abs(remaining))}`}
          </Text>
          <Text style={styles.budgetPercentText}>
            {Math.round(budgetRatio * 100)}%
          </Text>
        </View>
      </View>

      {/* Last 7 Days Bar Chart */}
      <View style={styles.card}>
        <View style={styles.cardHeaderRow}>
          <Text style={styles.cardTitle}>近 7 天消費趨勢</Text>
          <Text style={styles.cardSub}>每日加總</Text>
        </View>

        <View style={styles.chartContainer}>
          {chartData.series.map((item) => {
            const heightPct =
              item.total > 0 ? Math.max((item.total / chartData.maxVal) * 100, 6) : 2;
            const isToday = item.day === last7Days[last7Days.length - 1];
            return (
              <View key={item.day} style={styles.chartCol}>
                <Text style={styles.chartValLabel} numberOfLines={1}>
                  {item.total > 0 ? item.total : ''}
                </Text>
                <View style={styles.chartBarWrap}>
                  <View
                    style={[
                      styles.chartBar,
                      {
                        height: `${heightPct}%`,
                        backgroundColor:
                          item.total === 0
                            ? Colors.surfaceMuted
                            : isToday
                              ? Colors.primary
                              : '#64748B',
                      },
                    ]}
                  />
                </View>
                <Text
                  style={[
                    styles.chartDayLabel,
                    isToday && { color: Colors.primary, fontWeight: '700' },
                  ]}
                >
                  {isToday ? '今天' : item.label}
                </Text>
              </View>
            );
          })}
        </View>
      </View>

      {/* Category Breakdown (SQL GROUP BY + Tap to Expand Details) */}
      <View style={styles.card}>
        <View style={styles.cardHeaderRow}>
          <Text style={styles.cardTitle}>分類支出排行</Text>
          <Text style={styles.cardSub}>點分類可展開明細</Text>
        </View>

        {categorySummary.length === 0 ? (
          <Text style={styles.emptyText}>這個月份目前沒有消費紀錄。</Text>
        ) : (
          categorySummary.map((row) => {
            const cat = getCategoryConfig(row.category);
            const pct = monthTotal > 0 ? (row.total / monthTotal) * 100 : 0;
            const isExpanded = expandedCategory === row.category;
            const catItems = isExpanded
              ? monthTransactions.filter(
                  (t) =>
                    (t.type ?? 'expense') === 'expense' &&
                    t.category === row.category
                )
              : [];

            return (
              <View key={row.category} style={styles.catRow}>
                <Pressable
                  onPress={() => {
                    Haptics.selectionAsync();
                    setExpandedCategory((prev) =>
                      prev === row.category ? null : row.category
                    );
                  }}
                >
                  <View style={styles.catTopLine}>
                    <View style={styles.catLeft}>
                      <View
                        style={[
                          styles.catIconSmall,
                          { backgroundColor: cat.bgColor },
                        ]}
                      >
                        <Ionicons
                          name={cat.icon as keyof typeof Ionicons.glyphMap}
                          size={14}
                          color={cat.color}
                        />
                      </View>
                      <Text style={styles.catName}>{cat.label}</Text>
                      <Text style={styles.catCount}>{row.count} 筆</Text>
                    </View>
                    <View style={styles.catRight}>
                      <Text style={styles.catAmount}>
                        {formatCurrency(row.total)}
                      </Text>
                      <Text style={styles.catPct}>{Math.round(pct)}%</Text>
                      <Ionicons
                        name={isExpanded ? 'chevron-up' : 'chevron-down'}
                        size={14}
                        color={Colors.inkMuted}
                      />
                    </View>
                  </View>

                  <View style={styles.catBarTrack}>
                    <View
                      style={[
                        styles.catBarFill,
                        {
                          width: `${Math.max(Math.round(pct), 2)}%`,
                          backgroundColor: cat.color,
                        },
                      ]}
                    />
                  </View>
                </Pressable>

                {isExpanded && catItems.length > 0 ? (
                  <View style={styles.catDetailList}>
                    {catItems.map((tx) => (
                      <View key={tx.id} style={styles.catDetailRow}>
                        <View style={{ flex: 1, marginRight: 8 }}>
                          <Text style={styles.catDetailNote} numberOfLines={1}>
                            {tx.note || cat.label}
                          </Text>
                          <Text style={styles.catDetailDate}>
                            {tx.created_at.slice(5, 10)}{' '}
                            {formatTimeShort(tx.created_at)}
                          </Text>
                        </View>
                        <Text style={styles.catDetailAmount}>
                          -{formatCurrency(tx.amount)}
                        </Text>
                      </View>
                    ))}
                  </View>
                ) : null}
              </View>
            );
          })
        )}
      </View>

      {/* Monthly Cashflow Insight (Subscriptions + Loans vs Dividends) */}
      <View style={styles.insightCard}>
        <View style={styles.insightIconWrap}>
          <Ionicons name="wallet" size={20} color="#5EEAD4" />
        </View>
        <View style={styles.insightBody}>
          <Text style={styles.insightTitle}>每月固定現金流總覽</Text>
          <Text style={styles.insightDesc}>
            固定支出（訂閱 {formatCurrency(monthlySubs)} ＋ 貸款{' '}
            {formatCurrency(monthlyLoans)}）＝{' '}
            {formatCurrency(monthlySubs + monthlyLoans)} / 月
          </Text>
          {monthlyDca > 0 ? (
            <Text style={[styles.insightDesc, { color: '#93C5FD', marginTop: 3 }]}>
              定期定額投資：{formatCurrency(monthlyDca)} / 月（年約{' '}
              {formatCurrency(monthlyDca * 12)}）
            </Text>
          ) : null}
          {monthlyFixedIncome > 0 ? (
            <Text style={[styles.insightDesc, { color: '#6EE7B7', marginTop: 3 }]}>
              固定收入（房租／車位等）：+{formatCurrency(monthlyFixedIncome)} / 月
            </Text>
          ) : null}
          <Text style={[styles.insightDesc, { color: '#5EEAD4', marginTop: 3 }]}>
            {monthlyFixedIncome > 0
              ? `被動總收入（固定收入＋股息月均 ${formatCurrency(monthlyDividends)}）：+${formatCurrency(monthlyFixedIncome + monthlyDividends)} / 月`
              : `台股股息月均實領：+${formatCurrency(monthlyDividends)} / 月`}
            {monthlySubs + monthlyLoans > 0
              ? `（可抵銷 ${Math.round(
                  ((monthlyDividends + monthlyFixedIncome) /
                    (monthlySubs + monthlyLoans)) *
                    100
                )}% 固定支出）`
              : ''}
          </Text>
        </View>
      </View>

      {/* Font Size (Senior-Friendly) Settings Card */}
      <FontSizeSettingsCard />

      {/* Optional Cloud Account & Sync (Supabase Email OTP) */}
      <CloudAccountCard onDataRestored={onDataChanged} />

      {/* Advanced Import & Automation Entry */}
      <Pressable
        style={({ pressed }) => [
          styles.importEntryCard,
          pressed && { opacity: 0.85 },
        ]}
        onPress={() => {
          Haptics.selectionAsync();
          setImportModalVisible(true);
        }}
      >
        <View style={styles.importEntryIcon}>
          <Ionicons name="download-outline" size={20} color={Colors.primary} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={styles.importEntryTitle}>Siri 語音記帳與自動匯入</Text>
          <Text style={styles.importEntrySub}>
            一鍵安裝「嘿 Siri，秒記」、Apple Pay 零彈窗記帳、載具 CSV
          </Text>
        </View>
        <Ionicons name="chevron-forward" size={18} color={Colors.inkMuted} />
      </Pressable>

      {/* SQLite Status, Backup & Restore Tools */}
      <View style={styles.card}>
        <View style={styles.cardHeaderRow}>
          <Text style={styles.cardTitle}>資料備份與換手機還原</Text>
          <Text style={styles.cardSub}>quick_ledger.db</Text>
        </View>
        <Text style={styles.dbStatsText}>
          記帳 {counts.transactions} ｜ 訂閱 {counts.subscriptions} ｜ 貸款{' '}
          {counts.loans} ｜ 定期定額 {counts.dcaPlans} ｜ 股息 {counts.dividends}
        </Text>

        <View style={styles.backupRow}>
          <Pressable
            style={({ pressed }) => [
              styles.backupPrimaryBtn,
              pressed && { opacity: 0.85 },
              backupBusy && { opacity: 0.6 },
            ]}
            onPress={handleExportBackup}
            disabled={backupBusy}
          >
            <Ionicons name="cloud-upload-outline" size={16} color="#FFFFFF" />
            <Text style={styles.backupPrimaryText}>匯出備份檔 (iCloud)</Text>
          </Pressable>
          <Pressable
            style={({ pressed }) => [
              styles.backupRestoreBtn,
              pressed && { opacity: 0.8 },
              backupBusy && { opacity: 0.6 },
            ]}
            onPress={handleRestoreBackup}
            disabled={backupBusy}
          >
            <Ionicons
              name="cloud-download-outline"
              size={16}
              color={Colors.ink}
            />
            <Text style={styles.backupRestoreText}>還原備份 (換手機)</Text>
          </Pressable>
        </View>

        <View style={styles.dbButtonsRow}>
          <Pressable
            style={styles.secondaryBtn}
            onPress={() => {
              Haptics.selectionAsync();
              onOpenGuide();
            }}
          >
            <Ionicons name="sparkles-outline" size={15} color={Colors.primary} />
            <Text style={styles.secondaryBtnText}>重看功能導覽</Text>
          </Pressable>
          <Pressable style={styles.dangerBtn} onPress={handleClearAll}>
            <Ionicons name="trash-outline" size={15} color={Colors.danger} />
            <Text style={styles.dangerBtnText}>清空所有資料</Text>
          </Pressable>
        </View>
      </View>

      {/* Import & Automation Modal */}
      <Modal
        visible={importModalVisible}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setImportModalVisible(false)}
      >
        <View style={styles.importModalWrap}>
          <View style={styles.importModalHeader}>
            <Text style={styles.importModalTitle}>匯入與自動化設定</Text>
            <Pressable
              onPress={() => setImportModalVisible(false)}
              hitSlop={12}
            >
              <Text style={styles.importModalClose}>完成</Text>
            </Pressable>
          </View>
          <ImportTab
            onDataChanged={onDataChanged}
            onSimulateDeepLink={onSimulateDeepLink}
          />
        </View>
      </Modal>

      {/* Budget Edit Modal */}
      <Modal
        visible={budgetModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setBudgetModalVisible(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.budgetModalCard}>
            <Text style={styles.budgetModalTitle}>設定每月預算 (NT$)</Text>
            <TextInput
              style={styles.budgetInput}
              value={budgetInput}
              onChangeText={(t) => setBudgetInput(t.replace(/[^0-9]/g, ''))}
              keyboardType="number-pad"
              autoFocus
            />
            <View style={styles.budgetModalActions}>
              <Pressable
                style={styles.modalCancelBtn}
                onPress={() => setBudgetModalVisible(false)}
              >
                <Text style={styles.modalCancelText}>取消</Text>
              </Pressable>
              <Pressable
                style={styles.modalSaveBtn}
                onPress={handleSaveBudget}
              >
                <Text style={styles.modalSaveText}>儲存</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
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
    paddingBottom: 40,
  },
  monthBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: Colors.surface,
    borderRadius: 14,
    paddingHorizontal: 10,
    paddingVertical: 8,
    marginBottom: 14,
    ...Shadows.card,
  },
  monthArrowBtn: {
    padding: 8,
    borderRadius: 10,
    backgroundColor: Colors.background,
  },
  monthTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: Colors.ink,
  },
  balanceCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Colors.surface,
    borderRadius: 16,
    paddingVertical: 14,
    paddingHorizontal: 10,
    marginBottom: 14,
    ...Shadows.card,
  },
  balanceCol: {
    flex: 1,
    alignItems: 'center',
  },
  balanceDivider: {
    width: 1,
    height: 28,
    backgroundColor: Colors.border,
  },
  balanceLabel: {
    fontSize: 11,
    color: Colors.inkMuted,
    marginBottom: 4,
  },
  balanceValue: {
    fontSize: 13,
    fontWeight: '800',
    color: Colors.ink,
    fontVariant: ['tabular-nums'],
  },
  card: {
    backgroundColor: Colors.surface,
    borderRadius: 18,
    padding: 16,
    marginBottom: 14,
    ...Shadows.card,
  },
  cardHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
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
  linkText: {
    fontSize: 13,
    fontWeight: '700',
    color: Colors.primary,
  },
  budgetMainRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 6,
    marginBottom: 10,
  },
  budgetSpent: {
    fontSize: 26,
    fontWeight: '800',
    color: Colors.ink,
    fontVariant: ['tabular-nums'],
  },
  budgetTarget: {
    fontSize: 14,
    color: Colors.inkMuted,
    fontVariant: ['tabular-nums'],
  },
  progressTrack: {
    height: 10,
    borderRadius: 5,
    backgroundColor: Colors.surfaceMuted,
    overflow: 'hidden',
    marginBottom: 8,
  },
  progressFill: {
    height: '100%',
    borderRadius: 5,
  },
  budgetFooterRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  budgetStatusText: {
    fontSize: 13,
    fontWeight: '600',
  },
  budgetPercentText: {
    fontSize: 13,
    fontWeight: '700',
    color: Colors.inkSecondary,
    fontVariant: ['tabular-nums'],
  },
  chartContainer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    height: 150,
    paddingTop: 12,
  },
  chartCol: {
    flex: 1,
    alignItems: 'center',
    height: '100%',
  },
  chartValLabel: {
    fontSize: 10,
    color: Colors.inkMuted,
    marginBottom: 4,
    height: 14,
    fontVariant: ['tabular-nums'],
  },
  chartBarWrap: {
    flex: 1,
    width: '62%',
    justifyContent: 'flex-end',
  },
  chartBar: {
    width: '100%',
    borderRadius: 6,
    minHeight: 4,
  },
  chartDayLabel: {
    fontSize: 11,
    color: Colors.inkSecondary,
    marginTop: 6,
  },
  emptyText: {
    fontSize: 13,
    color: Colors.inkMuted,
    textAlign: 'center',
    paddingVertical: 14,
  },
  catRow: {
    marginBottom: 12,
  },
  catTopLine: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  catLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  catIconSmall: {
    width: 26,
    height: 26,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  catName: {
    fontSize: 14,
    fontWeight: '600',
    color: Colors.ink,
  },
  catCount: {
    fontSize: 12,
    color: Colors.inkMuted,
  },
  catRight: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 8,
  },
  catAmount: {
    fontSize: 14,
    fontWeight: '700',
    color: Colors.ink,
    fontVariant: ['tabular-nums'],
  },
  catPct: {
    fontSize: 12,
    fontWeight: '600',
    color: Colors.inkMuted,
    width: 34,
    textAlign: 'right',
    fontVariant: ['tabular-nums'],
  },
  catBarTrack: {
    height: 7,
    borderRadius: 4,
    backgroundColor: Colors.surfaceMuted,
    overflow: 'hidden',
  },
  catBarFill: {
    height: '100%',
    borderRadius: 4,
  },
  catDetailList: {
    marginTop: 8,
    backgroundColor: Colors.background,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  catDetailRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: Colors.border,
  },
  catDetailNote: {
    fontSize: 13,
    fontWeight: '600',
    color: Colors.ink,
  },
  catDetailDate: {
    fontSize: 11,
    color: Colors.inkMuted,
    marginTop: 1,
  },
  catDetailAmount: {
    fontSize: 13,
    fontWeight: '700',
    color: Colors.ink,
    fontVariant: ['tabular-nums'],
  },
  insightCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: Colors.cardDark,
    borderRadius: 16,
    padding: 16,
    marginBottom: 14,
  },
  insightIconWrap: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: Colors.cardDarkSecondary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  insightBody: {
    flex: 1,
  },
  insightTitle: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
    marginBottom: 3,
  },
  insightDesc: {
    color: '#CBD5E1',
    fontSize: 13,
    lineHeight: 18,
  },
  dbStatsText: {
    fontSize: 13,
    color: Colors.inkSecondary,
    marginBottom: 12,
    fontVariant: ['tabular-nums'],
  },
  dbButtonsRow: {
    flexDirection: 'row',
    gap: 10,
  },
  backupRow: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 10,
  },
  backupPrimaryBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: Colors.primary,
    paddingVertical: 11,
    borderRadius: 12,
  },
  backupPrimaryText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  backupRestoreBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: Colors.surfaceMuted,
    paddingVertical: 11,
    borderRadius: 12,
  },
  backupRestoreText: {
    fontSize: 13,
    fontWeight: '700',
    color: Colors.ink,
  },
  importEntryCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: Colors.surface,
    borderRadius: 16,
    padding: 14,
    marginBottom: 14,
    ...Shadows.card,
  },
  importEntryIcon: {
    width: 38,
    height: 38,
    borderRadius: 11,
    backgroundColor: Colors.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  importEntryTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: Colors.ink,
  },
  importEntrySub: {
    fontSize: 12,
    color: Colors.inkMuted,
    marginTop: 2,
  },
  importModalWrap: {
    flex: 1,
    backgroundColor: Colors.background,
  },
  importModalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 18,
    paddingVertical: 14,
    backgroundColor: Colors.surface,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: Colors.border,
  },
  importModalTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: Colors.ink,
  },
  importModalClose: {
    fontSize: 15,
    fontWeight: '700',
    color: Colors.primary,
  },
  secondaryBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: Colors.primaryLight,
    paddingVertical: 10,
    borderRadius: 12,
  },
  secondaryBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: Colors.primaryDark,
  },
  dangerBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: Colors.dangerLight,
    paddingVertical: 10,
    borderRadius: 12,
  },
  dangerBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: Colors.danger,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.45)',
    justifyContent: 'center',
    padding: 24,
  },
  budgetModalCard: {
    backgroundColor: Colors.surface,
    borderRadius: 18,
    padding: 20,
  },
  budgetModalTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: Colors.ink,
    marginBottom: 12,
  },
  budgetInput: {
    backgroundColor: Colors.background,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: Colors.border,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 20,
    fontWeight: '700',
    color: Colors.ink,
    marginBottom: 16,
    fontVariant: ['tabular-nums'],
  },
  budgetModalActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 10,
  },
  modalCancelBtn: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 10,
    backgroundColor: Colors.surfaceMuted,
  },
  modalCancelText: {
    fontSize: 14,
    fontWeight: '600',
    color: Colors.inkSecondary,
  },
  modalSaveBtn: {
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 10,
    backgroundColor: Colors.primary,
  },
  modalSaveText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
  },
});
