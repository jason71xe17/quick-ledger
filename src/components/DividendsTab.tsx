import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { STOCK_PRESETS } from '../constants/categories';
import {
  addStockDividend,
  addTransaction,
  deleteStockDividend,
  getAllStockDividends,
  updateStockDividend,
} from '../db/database';
import { Colors, Shadows, formatCurrency } from '../theme';
import { DividendFrequency, StockDividend } from '../types';
import {
  NHI_THRESHOLD,
  calculateDividendPayout,
  getFrequencyLabel,
} from '../utils/finance';

interface DividendsTabProps {
  dataVersion: number;
  onDataChanged: () => void;
}

const FREQUENCIES: Array<{ key: DividendFrequency; label: string }> = [
  { key: 'monthly', label: '月配' },
  { key: 'quarterly', label: '季配' },
  { key: 'semiannual', label: '半年配' },
  { key: 'yearly', label: '年配' },
];

export const DividendsTab: React.FC<DividendsTabProps> = ({
  dataVersion,
  onDataChanged,
}) => {
  const [items, setItems] = useState<StockDividend[]>([]);
  const [modalVisible, setModalVisible] = useState(false);
  const [editingItem, setEditingItem] = useState<StockDividend | null>(null);

  // Form states
  const [symbol, setSymbol] = useState('');
  const [name, setName] = useState('');
  const [sharesText, setSharesText] = useState('1000');
  const [dpsText, setDpsText] = useState('');
  const [frequency, setFrequency] = useState<DividendFrequency>('quarterly');
  const [feeText, setFeeText] = useState('10');
  const [applyNhi, setApplyNhi] = useState(true);
  const [payDate, setPayDate] = useState('');
  const [note, setNote] = useState('');

  const loadData = useCallback(async () => {
    const rows = await getAllStockDividends();
    setItems(rows);
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData, dataVersion]);

  const summary = useMemo(() => {
    let annualNet = 0;
    let totalShares = 0;
    let totalAnnualFees = 0;
    for (const item of items) {
      const calc = calculateDividendPayout(item);
      annualNet += calc.annualNet;
      totalShares += item.shares;
      totalAnnualFees += (calc.remittanceFee + calc.nhiFee) * calc.payoutsPerYear;
    }
    return {
      count: items.length,
      totalShares,
      annualNet,
      monthlyAvgNet: annualNet / 12,
      totalAnnualFees,
    };
  }, [items]);

  // Modal 即時試算預覽
  const livePreview = useMemo(() => {
    return calculateDividendPayout({
      shares: Number(sharesText) || 0,
      dividend_per_share: Number(dpsText) || 0,
      frequency,
      remittance_fee: Number(feeText) || 0,
      apply_nhi: applyNhi ? 1 : 0,
    });
  }, [sharesText, dpsText, frequency, feeText, applyNhi]);

  const openAddModal = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setEditingItem(null);
    setSymbol('');
    setName('');
    setSharesText('1000');
    setDpsText('');
    setFrequency('quarterly');
    setFeeText('10');
    setApplyNhi(true);
    setPayDate('');
    setNote('');
    setModalVisible(true);
  };

  const openEditModal = (item: StockDividend) => {
    Haptics.selectionAsync();
    setEditingItem(item);
    setSymbol(item.symbol);
    setName(item.name);
    setSharesText(String(Math.round(item.shares)));
    setDpsText(String(item.dividend_per_share));
    setFrequency(item.frequency);
    setFeeText(String(item.remittance_fee));
    setApplyNhi(item.apply_nhi === 1);
    setPayDate(item.pay_date);
    setNote(item.note);
    setModalVisible(true);
  };

  const applyStockPreset = (preset: (typeof STOCK_PRESETS)[number]) => {
    Haptics.selectionAsync();
    setSymbol(preset.symbol);
    setName(preset.name);
    setDpsText(String(preset.dividend_per_share));
    setFrequency(preset.frequency);
  };

  const handleSave = async () => {
    if (!symbol.trim() && !name.trim()) {
      Alert.alert('請輸入股票代號或名稱', '例：00878、2330');
      return;
    }
    const shares = Math.round(Number(sharesText));
    const dps = Number(dpsText);
    const fee = Number(feeText) || 0;
    if (!Number.isFinite(shares) || shares <= 0) {
      Alert.alert('請輸入有效股數', '例：1000 股（1 張）或零股 350 股');
      return;
    }
    if (!Number.isFinite(dps) || dps <= 0) {
      Alert.alert('請輸入每股配息金額', '例：0.55 或 4.5');
      return;
    }

    try {
      if (editingItem) {
        await updateStockDividend(editingItem.id, {
          symbol: symbol.trim() || name.trim(),
          name: name.trim() || symbol.trim(),
          shares,
          dividend_per_share: dps,
          frequency,
          remittance_fee: fee,
          apply_nhi: applyNhi,
          pay_date: payDate,
          note,
        });
      } else {
        await addStockDividend({
          symbol: symbol.trim() || name.trim(),
          name: name.trim() || symbol.trim(),
          shares,
          dividend_per_share: dps,
          frequency,
          remittance_fee: fee,
          apply_nhi: applyNhi,
          pay_date: payDate,
          note,
        });
      }
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setModalVisible(false);
      onDataChanged();
    } catch (err) {
      Alert.alert('儲存失敗', String(err));
    }
  };

  const handleLogDividendIncome = (item: StockDividend) => {
    const calc = calculateDividendPayout(item);
    Alert.alert(
      '計入股息收入？',
      `將寫入一筆「${item.symbol} ${item.name}」實領股息收入 +${formatCurrency(
        calc.netAmount
      )}（已扣匯費與二代健保）到你的收支紀錄。`,
      [
        { text: '取消', style: 'cancel' },
        {
          text: '確定入帳',
          onPress: async () => {
            await addTransaction(
              calc.netAmount,
              'inc_dividend',
              `${item.symbol} ${item.name} 股息實領`,
              undefined,
              undefined,
              'dividend',
              'income'
            );
            await Haptics.notificationAsync(
              Haptics.NotificationFeedbackType.Success
            );
            onDataChanged();
          },
        },
      ]
    );
  };

  const handleDelete = (item: StockDividend) => {
    Alert.alert('刪除持股配息？', `確定要移除「${item.symbol} ${item.name}」嗎？`, [
      { text: '取消', style: 'cancel' },
      {
        text: '刪除',
        style: 'destructive',
        onPress: async () => {
          await deleteStockDividend(item.id);
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
          onDataChanged();
        },
      },
    ]);
  };

  return (
    <View style={styles.flex}>
      <ScrollView
        style={styles.container}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
      >
        {/* Passive Income Hero */}
        <View style={styles.heroCard}>
          <View style={styles.heroHeaderRow}>
            <View>
              <Text style={styles.heroLabel}>預估全年實領股息（扣費後）</Text>
              <Text style={styles.heroAmount}>
                {formatCurrency(summary.annualNet)}
                <Text style={styles.heroUnit}> / 年</Text>
              </Text>
            </View>
            <Pressable style={styles.addBtn} onPress={openAddModal}>
              <Ionicons name="add" size={18} color="#0F172A" />
              <Text style={styles.addBtnText}>新增</Text>
            </Pressable>
          </View>

          <View style={styles.heroStatsRow}>
            <View style={styles.heroChip}>
              <Text style={styles.heroChipLabel}>平均每月加薪</Text>
              <Text style={[styles.heroChipValue, { color: '#5EEAD4' }]}>
                +{formatCurrency(summary.monthlyAvgNet)}
              </Text>
            </View>
            <View style={styles.heroChip}>
              <Text style={styles.heroChipLabel}>總持有股數</Text>
              <Text style={styles.heroChipValue} numberOfLines={1}>
                {summary.totalShares.toLocaleString()} 股
              </Text>
            </View>
            <View style={styles.heroChip}>
              <Text style={styles.heroChipLabel}>年扣匯費/健保</Text>
              <Text style={[styles.heroChipValue, { color: '#FCA5A5' }]}>
                -{formatCurrency(summary.totalAnnualFees)}
              </Text>
            </View>
          </View>
        </View>

        {/* Dividend List */}
        {items.length === 0 ? (
          <View style={styles.emptyCard}>
            <Ionicons name="trending-up-outline" size={40} color={Colors.inkMuted} />
            <Text style={styles.emptyTitle}>追蹤台股配息與實際入袋淨額</Text>
            <Text style={styles.emptyDesc}>
              輸入持有股數與每股配息，自動扣除跨行匯費（預設 10 元）與單筆滿 2 萬的二代健保 2.11%，幫你算清實領股息！
            </Text>
            <Pressable style={styles.emptyAddBtn} onPress={openAddModal}>
              <Ionicons name="add-circle-outline" size={18} color="#FFFFFF" />
              <Text style={styles.emptyAddBtnText}>新增第一檔持股配息</Text>
            </Pressable>
          </View>
        ) : (
          items.map((item) => {
            const calc = calculateDividendPayout(item);
            return (
              <View key={item.id} style={styles.stockCard}>
                <View style={styles.stockTopRow}>
                  <View style={styles.stockTitleWrap}>
                    <View style={styles.symbolRow}>
                      <View style={styles.symbolBadge}>
                        <Text style={styles.symbolText}>{item.symbol}</Text>
                      </View>
                      <Text style={styles.stockName} numberOfLines={1}>
                        {item.name}
                      </Text>
                    </View>
                    <Text style={styles.stockMeta}>
                      持有 {calc.shares.toLocaleString()} 股
                      {calc.shares >= 1000
                        ? `（${(calc.shares / 1000).toFixed(calc.shares % 1000 === 0 ? 0 : 2)} 張）`
                        : ''}
                      · 每股 {item.dividend_per_share} 元 ·{' '}
                      {getFrequencyLabel(item.frequency)}
                      {item.pay_date ? ` · ${item.pay_date}` : ''}
                    </Text>
                  </View>

                  <View style={styles.cardIcons}>
                    <Pressable
                      onPress={() => openEditModal(item)}
                      style={styles.iconBtn}
                      hitSlop={8}
                    >
                      <Ionicons
                        name="create-outline"
                        size={18}
                        color={Colors.inkSecondary}
                      />
                    </Pressable>
                    <Pressable
                      onPress={() => handleDelete(item)}
                      style={styles.iconBtn}
                      hitSlop={8}
                    >
                      <Ionicons
                        name="trash-outline"
                        size={18}
                        color={Colors.inkMuted}
                      />
                    </Pressable>
                  </View>
                </View>

                {/* Net Payout Breakdown */}
                <View style={styles.payoutBox}>
                  <View style={styles.payoutMainCol}>
                    <Text style={styles.payoutLabel}>單次實領淨額</Text>
                    <Text style={styles.payoutNet}>
                      {formatCurrency(calc.netAmount)}
                    </Text>
                  </View>
                  <View style={styles.payoutDetailCol}>
                    <Text style={styles.detailLine}>
                      稅前配息：{formatCurrency(calc.grossAmount)}
                    </Text>
                    <Text style={styles.detailLine}>
                      匯費：-{formatCurrency(calc.remittanceFee)}
                      {calc.nhiFee > 0
                        ? ` ｜ 二代健保：-${formatCurrency(calc.nhiFee)}`
                        : ' ｜ 二代健保：免扣'}
                    </Text>
                    <Text style={styles.annualLine}>
                      年化實領：{formatCurrency(calc.annualNet)}（月均{' '}
                      {formatCurrency(calc.monthlyAvgNet)}）
                    </Text>
                  </View>

                  <Pressable
                    style={({ pressed }) => [
                      styles.logIncomeBtn,
                      pressed && { opacity: 0.75 },
                    ]}
                    onPress={() => handleLogDividendIncome(item)}
                  >
                    <Ionicons
                      name="add-circle-outline"
                      size={15}
                      color={Colors.success}
                    />
                    <Text style={styles.logIncomeBtnText}>
                      計入本月股息收入 (+{formatCurrency(calc.netAmount)})
                    </Text>
                  </Pressable>
                </View>
              </View>
            );
          })
        )}
      </ScrollView>

      {/* Add / Edit Stock Dividend Modal */}
      <Modal
        visible={modalVisible}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setModalVisible(false)}
      >
        <KeyboardAvoidingView
          style={styles.modalContainer}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <View style={styles.modalHeader}>
            <Pressable onPress={() => setModalVisible(false)} hitSlop={10}>
              <Text style={styles.modalCancelText}>取消</Text>
            </Pressable>
            <Text style={styles.modalTitle}>
              {editingItem ? '編輯股票配息' : '新增股票配息'}
            </Text>
            <Pressable onPress={handleSave} hitSlop={10}>
              <Text style={styles.modalSaveText}>儲存</Text>
            </Pressable>
          </View>

          <ScrollView
            style={styles.modalScroll}
            contentContainerStyle={styles.modalContent}
            keyboardShouldPersistTaps="handled"
          >
            {!editingItem ? (
              <View style={styles.fieldBlock}>
                <Text style={styles.fieldLabel}>熱門台股快速帶入</Text>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.presetsRow}
                >
                  {STOCK_PRESETS.map((p) => (
                    <Pressable
                      key={p.symbol}
                      style={styles.presetChip}
                      onPress={() => applyStockPreset(p)}
                    >
                      <Text style={styles.presetSymbol}>{p.symbol}</Text>
                      <Text style={styles.presetName}>{p.name}</Text>
                    </Pressable>
                  ))}
                </ScrollView>
              </View>
            ) : null}

            {/* Live Calculation Preview Banner */}
            <View style={styles.previewCard}>
              <View style={styles.previewTop}>
                <Text style={styles.previewTitle}>即時實領試算（單次）</Text>
                <Text style={styles.previewNet}>
                  {formatCurrency(livePreview.netAmount)}
                </Text>
              </View>
              <Text style={styles.previewSub}>
                {livePreview.shares.toLocaleString()} 股 × 稅前{' '}
                {formatCurrency(livePreview.grossAmount)} − 匯費{' '}
                {formatCurrency(livePreview.remittanceFee)} − 二代健保{' '}
                {formatCurrency(livePreview.nhiFee)}
              </Text>
              <Text style={styles.previewAnnual}>
                預估年化實領：{formatCurrency(livePreview.annualNet)}（月均{' '}
                {formatCurrency(livePreview.monthlyAvgNet)}）
              </Text>
            </View>

            <View style={styles.fieldRow}>
              <View style={[styles.fieldBlock, { width: 120 }]}>
                <Text style={styles.fieldLabel}>股票代號</Text>
                <TextInput
                  style={styles.textInput}
                  value={symbol}
                  onChangeText={setSymbol}
                  placeholder="00878"
                  placeholderTextColor={Colors.inkMuted}
                  autoCapitalize="characters"
                />
              </View>
              <View style={[styles.fieldBlock, { flex: 1 }]}>
                <Text style={styles.fieldLabel}>股票名稱</Text>
                <TextInput
                  style={styles.textInput}
                  value={name}
                  onChangeText={setName}
                  placeholder="國泰永續高股息"
                  placeholderTextColor={Colors.inkMuted}
                />
              </View>
            </View>

            <View style={styles.fieldRow}>
              <View style={[styles.fieldBlock, { flex: 1 }]}>
                <Text style={styles.fieldLabel}>持有股數</Text>
                <TextInput
                  style={styles.textInput}
                  value={sharesText}
                  onChangeText={(t) => setSharesText(t.replace(/[^0-9]/g, ''))}
                  placeholder="例：1000 或 350"
                  placeholderTextColor={Colors.inkMuted}
                  keyboardType="number-pad"
                />
              </View>
              <View style={[styles.fieldBlock, { flex: 1 }]}>
                <Text style={styles.fieldLabel}>每股現金股利 (元)</Text>
                <TextInput
                  style={styles.textInput}
                  value={dpsText}
                  onChangeText={(t) => setDpsText(t.replace(/[^0-9.]/g, ''))}
                  placeholder="例：0.55"
                  placeholderTextColor={Colors.inkMuted}
                  keyboardType="decimal-pad"
                />
              </View>
            </View>

            <View style={styles.quickSharesRow}>
              {[100, 500, 1000, 5000].map((delta) => (
                <Pressable
                  key={delta}
                  style={styles.quickShareChip}
                  onPress={() => {
                    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                    const cur = Number(sharesText) || 0;
                    setSharesText(String(cur + delta));
                  }}
                >
                  <Text style={styles.quickShareText}>
                    +{delta.toLocaleString()}股
                  </Text>
                </Pressable>
              ))}
            </View>

            <View style={styles.fieldBlock}>
              <Text style={styles.fieldLabel}>配息頻率</Text>
              <View style={styles.freqRow}>
                {FREQUENCIES.map((f) => {
                  const active = frequency === f.key;
                  return (
                    <Pressable
                      key={f.key}
                      style={[
                        styles.freqBtn,
                        active && styles.freqBtnActive,
                      ]}
                      onPress={() => {
                        Haptics.selectionAsync();
                        setFrequency(f.key);
                      }}
                    >
                      <Text
                        style={[
                          styles.freqText,
                          active && styles.freqTextActive,
                        ]}
                      >
                        {f.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            <View style={styles.fieldRow}>
              <View style={[styles.fieldBlock, { flex: 1 }]}>
                <Text style={styles.fieldLabel}>跨行匯費 / 手續費 (元)</Text>
                <TextInput
                  style={styles.textInput}
                  value={feeText}
                  onChangeText={(t) => setFeeText(t.replace(/[^0-9]/g, ''))}
                  placeholder="10（同銀行可填 0）"
                  placeholderTextColor={Colors.inkMuted}
                  keyboardType="number-pad"
                />
              </View>
              <View style={[styles.fieldBlock, { flex: 1 }]}>
                <Text style={styles.fieldLabel}>發放月份 / 備註</Text>
                <TextInput
                  style={styles.textInput}
                  value={payDate}
                  onChangeText={setPayDate}
                  placeholder="例：3/6/9/12月"
                  placeholderTextColor={Colors.inkMuted}
                />
              </View>
            </View>

            <View style={styles.switchRow}>
              <View style={{ flex: 1, marginRight: 12 }}>
                <Text style={styles.switchTitle}>
                  自動計算二代健保補充保費 (2.11%)
                </Text>
                <Text style={styles.switchSub}>
                  單筆股利達 {formatCurrency(NHI_THRESHOLD)} 自動扣除（ETF 收益平準金可依實際情況關閉）
                </Text>
              </View>
              <Switch
                value={applyNhi}
                onValueChange={(val) => {
                  Haptics.selectionAsync();
                  setApplyNhi(val);
                }}
                trackColor={{ false: '#CBD5E1', true: '#5EEAD4' }}
                thumbColor={applyNhi ? Colors.primary : '#F8FAFC'}
              />
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </Modal>
    </View>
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
    paddingBottom: 32,
  },
  heroCard: {
    backgroundColor: Colors.cardDark,
    borderRadius: 20,
    padding: 20,
    marginBottom: 16,
    ...Shadows.floating,
  },
  heroHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 16,
  },
  heroLabel: {
    color: '#94A3B8',
    fontSize: 13,
    marginBottom: 4,
  },
  heroAmount: {
    color: '#FFFFFF',
    fontSize: 28,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  heroUnit: {
    fontSize: 15,
    fontWeight: '500',
    color: '#94A3B8',
  },
  addBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#5EEAD4',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
  },
  addBtnText: {
    color: '#0F172A',
    fontSize: 14,
    fontWeight: '700',
  },
  heroStatsRow: {
    flexDirection: 'row',
    gap: 8,
  },
  heroChip: {
    flex: 1,
    backgroundColor: Colors.cardDarkSecondary,
    borderRadius: 12,
    padding: 10,
  },
  heroChipLabel: {
    color: '#94A3B8',
    fontSize: 11,
    marginBottom: 3,
  },
  heroChipValue: {
    color: '#F8FAFC',
    fontSize: 13,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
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
  emptyAddBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 18,
    backgroundColor: Colors.primary,
    paddingHorizontal: 18,
    paddingVertical: 11,
    borderRadius: 999,
  },
  emptyAddBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
  stockCard: {
    backgroundColor: Colors.surface,
    borderRadius: 16,
    padding: 14,
    marginBottom: 12,
    ...Shadows.card,
  },
  stockTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 12,
  },
  stockTitleWrap: {
    flex: 1,
    marginRight: 8,
  },
  symbolRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  symbolBadge: {
    backgroundColor: Colors.primaryLight,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  symbolText: {
    fontSize: 12,
    fontWeight: '800',
    color: Colors.primaryDark,
    fontVariant: ['tabular-nums'],
  },
  stockName: {
    fontSize: 16,
    fontWeight: '700',
    color: Colors.ink,
    flex: 1,
  },
  stockMeta: {
    fontSize: 12,
    color: Colors.inkSecondary,
    marginTop: 4,
  },
  cardIcons: {
    flexDirection: 'row',
    gap: 6,
  },
  iconBtn: {
    padding: 4,
  },
  payoutBox: {
    backgroundColor: Colors.background,
    borderRadius: 12,
    padding: 12,
    gap: 6,
  },
  payoutMainCol: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
  },
  payoutLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: Colors.inkSecondary,
  },
  payoutNet: {
    fontSize: 20,
    fontWeight: '800',
    color: Colors.success,
    fontVariant: ['tabular-nums'],
  },
  payoutDetailCol: {
    gap: 2,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: Colors.border,
    paddingTop: 6,
  },
  detailLine: {
    fontSize: 12,
    color: Colors.inkSecondary,
    fontVariant: ['tabular-nums'],
  },
  annualLine: {
    fontSize: 12,
    fontWeight: '700',
    color: Colors.primaryDark,
    marginTop: 2,
    fontVariant: ['tabular-nums'],
  },
  logIncomeBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    marginTop: 6,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: Colors.successLight,
  },
  logIncomeBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: Colors.success,
    fontVariant: ['tabular-nums'],
  },
  modalContainer: {
    flex: 1,
    backgroundColor: Colors.background,
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 18,
    paddingVertical: 14,
    backgroundColor: Colors.surface,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: Colors.border,
  },
  modalCancelText: {
    fontSize: 15,
    color: Colors.inkSecondary,
  },
  modalTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: Colors.ink,
  },
  modalSaveText: {
    fontSize: 15,
    fontWeight: '700',
    color: Colors.primary,
  },
  modalScroll: {
    flex: 1,
  },
  modalContent: {
    padding: 18,
    paddingBottom: 40,
  },
  fieldBlock: {
    marginBottom: 14,
  },
  fieldRow: {
    flexDirection: 'row',
    gap: 10,
  },
  fieldLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: Colors.inkSecondary,
    marginBottom: 6,
  },
  presetsRow: {
    gap: 8,
    paddingVertical: 2,
  },
  presetChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.border,
    paddingHorizontal: 11,
    paddingVertical: 8,
    borderRadius: 999,
  },
  presetSymbol: {
    fontSize: 12,
    fontWeight: '800',
    color: Colors.primary,
  },
  presetName: {
    fontSize: 12,
    fontWeight: '600',
    color: Colors.ink,
  },
  previewCard: {
    backgroundColor: Colors.cardDark,
    borderRadius: 14,
    padding: 14,
    marginBottom: 16,
  },
  previewTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    marginBottom: 4,
  },
  previewTitle: {
    color: '#94A3B8',
    fontSize: 12,
  },
  previewNet: {
    color: '#5EEAD4',
    fontSize: 22,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  previewSub: {
    color: '#CBD5E1',
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  previewAnnual: {
    color: '#F8FAFC',
    fontSize: 12,
    fontWeight: '700',
    marginTop: 4,
    fontVariant: ['tabular-nums'],
  },
  textInput: {
    backgroundColor: Colors.surface,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 11,
    fontSize: 15,
    color: Colors.ink,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  freqRow: {
    flexDirection: 'row',
    gap: 8,
  },
  quickSharesRow: {
    flexDirection: 'row',
    gap: 6,
    marginTop: -6,
    marginBottom: 14,
  },
  quickShareChip: {
    flex: 1,
    backgroundColor: Colors.surfaceMuted,
    paddingVertical: 7,
    borderRadius: 999,
    alignItems: 'center',
  },
  quickShareText: {
    fontSize: 11,
    fontWeight: '700',
    color: Colors.inkSecondary,
    fontVariant: ['tabular-nums'],
  },
  freqBtn: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 10,
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.border,
    alignItems: 'center',
  },
  freqBtnActive: {
    backgroundColor: Colors.primaryLight,
    borderColor: Colors.primary,
  },
  freqText: {
    fontSize: 13,
    fontWeight: '600',
    color: Colors.inkSecondary,
  },
  freqTextActive: {
    color: Colors.primaryDark,
    fontWeight: '700',
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Colors.surface,
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  switchTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: Colors.ink,
  },
  switchSub: {
    fontSize: 11,
    color: Colors.inkMuted,
    marginTop: 2,
    lineHeight: 16,
  },
});
