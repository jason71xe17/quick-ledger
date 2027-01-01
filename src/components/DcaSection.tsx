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
import { DCA_PRESETS } from '../constants/categories';
import {
  addDcaPlan,
  countDeductDaysPerMonth,
  deleteDcaPlan,
  getAllDcaPlans,
  logDcaExecution,
  setDcaPlanStatus,
  toggleDcaPlanActive,
  updateDcaPlan,
} from '../db/database';
import { Colors, Shadows, formatCurrency } from '../theme';
import { DcaPlan } from '../types';

interface DcaSectionProps {
  dataVersion: number;
  onDataChanged: () => void;
}

const DEDUCT_DAY_PRESETS = [
  { label: '每月1次 (6號)', val: '6' },
  { label: '每月2次 (6,16號)', val: '6,16' },
  { label: '每月3次 (6,16,26號)', val: '6,16,26' },
];

export const DcaSection: React.FC<DcaSectionProps> = ({
  dataVersion,
  onDataChanged,
}) => {
  const [plans, setPlans] = useState<DcaPlan[]>([]);
  const [modalVisible, setModalVisible] = useState(false);
  const [editingPlan, setEditingPlan] = useState<DcaPlan | null>(null);
  const [showStopped, setShowStopped] = useState(false);

  // Form states
  const [symbol, setSymbol] = useState('');
  const [name, setName] = useState('');
  const [broker, setBroker] = useState('');
  const [amountText, setAmountText] = useState('5000');
  const [feeText, setFeeText] = useState('1');
  const [deductDays, setDeductDays] = useState('6');
  const [totalInvestedText, setTotalInvestedText] = useState('0');
  const [investedCountText, setInvestedCountText] = useState('0');
  const [note, setNote] = useState('');

  const loadData = useCallback(async () => {
    const rows = await getAllDcaPlans();
    setPlans(rows);
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData, dataVersion]);

  const { ongoingPlans, stoppedPlans } = useMemo(() => {
    const ongoing: DcaPlan[] = [];
    const stopped: DcaPlan[] = [];
    for (const p of plans) {
      if (p.status === 'stopped') stopped.push(p);
      else ongoing.push(p);
    }
    return { ongoingPlans: ongoing, stoppedPlans: stopped };
  }, [plans]);

  const summary = useMemo(() => {
    const active = ongoingPlans.filter(
      (p) => p.is_active === 1 && p.status === 'active'
    );
    const monthlyTotal = active.reduce(
      (acc, p) => acc + p.amount * countDeductDaysPerMonth(p.deduct_days),
      0
    );
    // 包含已暫停與已終止的歷史累計投入，不讓停扣把過去本金抹掉
    const cumulativeTotal = plans.reduce((acc, p) => acc + p.total_invested, 0);
    return {
      activeCount: active.length,
      monthlyTotal,
      yearlyTotal: monthlyTotal * 12,
      cumulativeTotal,
    };
  }, [plans, ongoingPlans]);

  const openAddModal = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setEditingPlan(null);
    setSymbol('');
    setName('');
    setBroker('');
    setAmountText('5000');
    setFeeText('1');
    setDeductDays('6');
    setTotalInvestedText('0');
    setInvestedCountText('0');
    setNote('');
    setModalVisible(true);
  };

  const openEditModal = (plan: DcaPlan) => {
    Haptics.selectionAsync();
    setEditingPlan(plan);
    setSymbol(plan.symbol);
    setName(plan.name);
    setBroker(plan.broker);
    setAmountText(String(Math.round(plan.amount)));
    setFeeText(String(Math.round(plan.fee)));
    setDeductDays(plan.deduct_days);
    setTotalInvestedText(String(Math.round(plan.total_invested)));
    setInvestedCountText(String(plan.invested_count));
    setNote(plan.note);
    setModalVisible(true);
  };

  const applyPreset = (preset: (typeof DCA_PRESETS)[number]) => {
    Haptics.selectionAsync();
    setSymbol(preset.symbol);
    setName(preset.name);
    setAmountText(String(preset.amount));
    setDeductDays(preset.deduct_days);
  };

  const handleSave = async () => {
    if (!symbol.trim() && !name.trim()) {
      Alert.alert('請輸入標的代號或名稱', '例：006208、0050、VOO');
      return;
    }
    const amount = Math.round(Number(amountText));
    const fee = Math.max(0, Math.round(Number(feeText) || 0));
    const totalInvested = Math.max(0, Math.round(Number(totalInvestedText) || 0));
    const investedCount = Math.max(0, Math.round(Number(investedCountText) || 0));

    if (!Number.isFinite(amount) || amount <= 0) {
      Alert.alert('請輸入每次扣款金額', '金額需大於 0');
      return;
    }

    try {
      if (editingPlan) {
        await updateDcaPlan(editingPlan.id, {
          symbol: symbol.trim() || name.trim(),
          name: name.trim() || symbol.trim(),
          broker,
          amount,
          fee,
          deduct_days: deductDays.trim() || '6',
          total_invested: totalInvested,
          invested_count: investedCount,
          note,
        });
      } else {
        await addDcaPlan({
          symbol: symbol.trim() || name.trim(),
          name: name.trim() || symbol.trim(),
          broker,
          amount,
          fee,
          deduct_days: deductDays.trim() || '6',
          total_invested: totalInvested,
          invested_count: investedCount,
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

  const handleLogExecution = (plan: DcaPlan) => {
    const totalOut = Math.round(plan.amount + Math.max(0, plan.fee));
    Alert.alert(
      '計入本次定期定額扣款？',
      `將記一筆「定期定額 ${plan.symbol} ${plan.name}」${formatCurrency(totalOut)}（含手續費 ${formatCurrency(
        plan.fee
      )}），並把累計投入更新為 ${formatCurrency(
        plan.total_invested + plan.amount
      )}（第 ${plan.invested_count + 1} 次）。`,
      [
        { text: '取消', style: 'cancel' },
        {
          text: '確定扣款',
          onPress: async () => {
            await logDcaExecution(plan);
            await Haptics.notificationAsync(
              Haptics.NotificationFeedbackType.Success
            );
            onDataChanged();
          },
        },
      ]
    );
  };

  const handleStopPlan = (plan: DcaPlan) => {
    Alert.alert(
      '終止這筆定期定額？',
      `終止「${plan.symbol} ${plan.name}」後將移至底部歷史區、不再計入每月投入，但已累計的 ${formatCurrency(
        plan.total_invested
      )}（${plan.invested_count} 次）會完整保留！`,
      [
        { text: '取消', style: 'cancel' },
        {
          text: '確定終止',
          style: 'destructive',
          onPress: async () => {
            await setDcaPlanStatus(plan.id, 'stopped');
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
            onDataChanged();
          },
        },
      ]
    );
  };

  const handleResumePlan = async (plan: DcaPlan) => {
    await setDcaPlanStatus(plan.id, 'active');
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    onDataChanged();
  };

  const handleDelete = (plan: DcaPlan) => {
    Alert.alert('刪除定期定額計畫？', `確定要刪除「${plan.symbol} ${plan.name}」嗎？`, [
      { text: '取消', style: 'cancel' },
      {
        text: '刪除',
        style: 'destructive',
        onPress: async () => {
          await deleteDcaPlan(plan.id);
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
          onDataChanged();
        },
      },
    ]);
  };

  const previewMonthly =
    (Number(amountText) || 0) * countDeductDaysPerMonth(deductDays || '6');

  return (
    <View>
      {/* DCA Hero Summary */}
      <View style={styles.heroCard}>
        <View style={styles.heroHeaderRow}>
          <View>
            <Text style={styles.heroLabel}>每月定期定額總投入</Text>
            <Text style={styles.heroAmount}>
              {formatCurrency(summary.monthlyTotal)}
              <Text style={styles.heroUnit}> / 月</Text>
            </Text>
          </View>
          <Pressable style={styles.addBtn} onPress={openAddModal}>
            <Ionicons name="add" size={18} color="#0F172A" />
            <Text style={styles.addBtnText}>新增投資</Text>
          </Pressable>
        </View>

        <View style={styles.heroStatsRow}>
          <View style={styles.heroChip}>
            <Text style={styles.heroChipLabel}>年化投入</Text>
            <Text style={styles.heroChipValue} numberOfLines={1}>
              {formatCurrency(summary.yearlyTotal)}
            </Text>
          </View>
          <View style={styles.heroChip}>
            <Text style={styles.heroChipLabel}>已累計投入</Text>
            <Text style={[styles.heroChipValue, { color: '#5EEAD4' }]} numberOfLines={1}>
              {formatCurrency(summary.cumulativeTotal)}
            </Text>
          </View>
          <View style={styles.heroChip}>
            <Text style={styles.heroChipLabel}>啟用標的</Text>
            <Text style={styles.heroChipValue}>{summary.activeCount} 檔</Text>
          </View>
        </View>
      </View>

      {/* Plans List */}
      {ongoingPlans.length === 0 ? (
        <View style={styles.emptyCard}>
          <Ionicons name="pie-chart-outline" size={40} color={Colors.inkMuted} />
          <Text style={styles.emptyTitle}>建立你的定期定額存股計畫</Text>
          <Text style={styles.emptyDesc}>
            記錄台股 ETF（006208、0050、00878）或美股（VOO、QQQ）的每月扣款日、金額與手續費，清楚追蹤每月固定投入與累計本金。
          </Text>
          <Pressable style={styles.emptyAddBtn} onPress={openAddModal}>
            <Ionicons name="add-circle-outline" size={18} color="#FFFFFF" />
            <Text style={styles.emptyAddBtnText}>新增第一檔定期定額</Text>
          </Pressable>
        </View>
      ) : (
        ongoingPlans.map((plan) => {
          const isActive = plan.is_active === 1;
          const timesPerMonth = countDeductDaysPerMonth(plan.deduct_days);
          const monthlySubtotal = plan.amount * timesPerMonth;

          return (
            <View
              key={plan.id}
              style={[styles.planCard, !isActive && styles.planCardPaused]}
            >
              <View style={styles.accentBar} />
              <View style={styles.planBody}>
                <View style={styles.topRow}>
                  <View style={styles.titleLine}>
                    <View style={styles.symbolBadge}>
                      <Text style={styles.symbolText}>{plan.symbol}</Text>
                    </View>
                    <Text style={styles.planName} numberOfLines={1}>
                      {plan.name}
                    </Text>
                    {plan.broker ? (
                      <View style={styles.brokerPill}>
                        <Text style={styles.brokerText}>{plan.broker}</Text>
                      </View>
                    ) : null}
                  </View>
                  <Text style={styles.planMeta}>
                    每月 {plan.deduct_days} 號扣款（共 {timesPerMonth} 次）· 手續費{' '}
                    {formatCurrency(plan.fee)}
                    {plan.note ? ` · ${plan.note}` : ''}
                  </Text>
                </View>

                <View style={styles.priceRow}>
                  <View>
                    <Text style={styles.monthlyPrice}>
                      {formatCurrency(monthlySubtotal)}
                      <Text style={styles.priceUnit}> / 月</Text>
                    </Text>
                    <Text style={styles.subHint}>
                      單次 {formatCurrency(plan.amount)} · 累計已投入{' '}
                      {formatCurrency(plan.total_invested)}（{plan.invested_count}{' '}
                      次）
                    </Text>
                  </View>
                </View>

                <View style={styles.actionsRow}>
                  <Pressable
                    style={({ pressed }) => [
                      styles.logBtn,
                      pressed && { opacity: 0.75 },
                    ]}
                    onPress={() => handleLogExecution(plan)}
                  >
                    <Ionicons
                      name="checkmark-done-outline"
                      size={15}
                      color={Colors.primaryDark}
                    />
                    <Text style={styles.logBtnText}>計入本次扣款</Text>
                  </Pressable>

                  <View style={styles.rightTools}>
                    <Pressable
                      style={styles.iconBtn}
                      onPress={() => handleStopPlan(plan)}
                      hitSlop={8}
                    >
                      <Ionicons
                        name="stop-circle-outline"
                        size={19}
                        color={Colors.warning}
                      />
                    </Pressable>
                    <Pressable
                      style={styles.iconBtn}
                      onPress={() => openEditModal(plan)}
                      hitSlop={8}
                    >
                      <Ionicons
                        name="create-outline"
                        size={18}
                        color={Colors.inkSecondary}
                      />
                    </Pressable>
                    <Pressable
                      style={styles.iconBtn}
                      onPress={() => handleDelete(plan)}
                      hitSlop={8}
                    >
                      <Ionicons
                        name="trash-outline"
                        size={18}
                        color={Colors.inkMuted}
                      />
                    </Pressable>
                    <Switch
                      value={isActive}
                      onValueChange={async (val) => {
                        Haptics.selectionAsync();
                        await toggleDcaPlanActive(plan.id, val);
                        onDataChanged();
                      }}
                      trackColor={{ false: '#CBD5E1', true: '#5EEAD4' }}
                      thumbColor={isActive ? Colors.primary : '#F8FAFC'}
                    />
                  </View>
                </View>
              </View>
            </View>
          );
        })
      )}

      {/* Stopped DCA Plans Archive */}
      {stoppedPlans.length > 0 ? (
        <View style={styles.archiveSection}>
          <Pressable
            style={styles.archiveHeader}
            onPress={() => {
              Haptics.selectionAsync();
              setShowStopped((v) => !v);
            }}
          >
            <Text style={styles.archiveHeaderText}>
              已終止定期定額（{stoppedPlans.length} 檔 · 累計本金已保留）
            </Text>
            <Ionicons
              name={showStopped ? 'chevron-up' : 'chevron-down'}
              size={16}
              color={Colors.inkMuted}
            />
          </Pressable>

          {showStopped
            ? stoppedPlans.map((plan) => (
                <View key={plan.id} style={styles.archivedCard}>
                  <View style={{ flex: 1 }}>
                    <View style={styles.titleLine}>
                      <View style={styles.stoppedPill}>
                        <Text style={styles.stoppedPillText}>已終止</Text>
                      </View>
                      <Text style={styles.archivedName} numberOfLines={1}>
                        {plan.symbol} {plan.name}
                      </Text>
                    </View>
                    <Text style={styles.archivedMeta}>
                      累計投入 {formatCurrency(plan.total_invested)}（
                      {plan.invested_count} 次）
                      {plan.ended_at ? ` · 終止於 ${plan.ended_at}` : ''}
                    </Text>
                  </View>
                  <Pressable
                    style={styles.resumeBtn}
                    onPress={() => handleResumePlan(plan)}
                  >
                    <Text style={styles.resumeBtnText}>重啟</Text>
                  </Pressable>
                  <Pressable
                    style={styles.iconBtn}
                    onPress={() => handleDelete(plan)}
                    hitSlop={8}
                  >
                    <Ionicons
                      name="trash-outline"
                      size={17}
                      color={Colors.inkMuted}
                    />
                  </Pressable>
                </View>
              ))
            : null}
        </View>
      ) : null}

      {/* Add / Edit DCA Modal */}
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
              {editingPlan ? '編輯定期定額' : '新增定期定額投資'}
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
            {!editingPlan ? (
              <View style={styles.fieldBlock}>
                <Text style={styles.fieldLabel}>熱門存股標的一鍵帶入</Text>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.presetsRow}
                >
                  {DCA_PRESETS.map((p) => (
                    <Pressable
                      key={p.symbol}
                      style={styles.presetChip}
                      onPress={() => applyPreset(p)}
                    >
                      <Text style={styles.presetSymbol}>{p.symbol}</Text>
                      <Text style={styles.presetName}>{p.name}</Text>
                    </Pressable>
                  ))}
                </ScrollView>
              </View>
            ) : null}

            {/* Live Monthly Preview */}
            <View style={styles.previewBanner}>
              <Text style={styles.previewLabel}>預估每月投入總額</Text>
              <Text style={styles.previewVal}>
                {formatCurrency(previewMonthly)} / 月（年約{' '}
                {formatCurrency(previewMonthly * 12)}）
              </Text>
            </View>

            <View style={styles.fieldRow}>
              <View style={[styles.fieldBlock, { width: 115 }]}>
                <Text style={styles.fieldLabel}>標的代號</Text>
                <TextInput
                  style={styles.textInput}
                  value={symbol}
                  onChangeText={setSymbol}
                  placeholder="006208"
                  placeholderTextColor={Colors.inkMuted}
                  autoCapitalize="characters"
                />
              </View>
              <View style={[styles.fieldBlock, { flex: 1 }]}>
                <Text style={styles.fieldLabel}>標的名稱</Text>
                <TextInput
                  style={styles.textInput}
                  value={name}
                  onChangeText={setName}
                  placeholder="富邦台50"
                  placeholderTextColor={Colors.inkMuted}
                />
              </View>
            </View>

            <View style={styles.fieldRow}>
              <View style={[styles.fieldBlock, { flex: 1 }]}>
                <Text style={styles.fieldLabel}>每次扣款金額 (NT$)</Text>
                <TextInput
                  style={styles.textInput}
                  value={amountText}
                  onChangeText={(t) => setAmountText(t.replace(/[^0-9]/g, ''))}
                  placeholder="5000"
                  placeholderTextColor={Colors.inkMuted}
                  keyboardType="number-pad"
                />
              </View>
              <View style={[styles.fieldBlock, { width: 120 }]}>
                <Text style={styles.fieldLabel}>單次手續費</Text>
                <TextInput
                  style={styles.textInput}
                  value={feeText}
                  onChangeText={(t) => setFeeText(t.replace(/[^0-9]/g, ''))}
                  placeholder="1"
                  placeholderTextColor={Colors.inkMuted}
                  keyboardType="number-pad"
                />
              </View>
            </View>

            <View style={styles.fieldBlock}>
              <Text style={styles.fieldLabel}>
                每月扣款日（多日用逗號分隔，例：6,16,26）
              </Text>
              <View style={styles.dayPresetsRow}>
                {DEDUCT_DAY_PRESETS.map((opt) => (
                  <Pressable
                    key={opt.val}
                    style={[
                      styles.dayChip,
                      deductDays === opt.val && styles.dayChipActive,
                    ]}
                    onPress={() => {
                      Haptics.selectionAsync();
                      setDeductDays(opt.val);
                    }}
                  >
                    <Text
                      style={[
                        styles.dayChipText,
                        deductDays === opt.val && styles.dayChipTextActive,
                      ]}
                    >
                      {opt.label}
                    </Text>
                  </Pressable>
                ))}
              </View>
              <TextInput
                style={styles.textInput}
                value={deductDays}
                onChangeText={setDeductDays}
                placeholder="6,16"
                placeholderTextColor={Colors.inkMuted}
              />
            </View>

            <View style={styles.ongoingTipBox}>
              <Text style={styles.ongoingTipText}>
                💡 已經正在進行的定期定額：直接填入券商帳上「目前已累計投入」與「已扣次數」，後續扣款就會從這裡接著累計！
              </Text>
            </View>

            <View style={styles.fieldRow}>
              <View style={[styles.fieldBlock, { flex: 1 }]}>
                <Text style={styles.fieldLabel}>目前已累計投入 (NT$)</Text>
                <TextInput
                  style={styles.textInput}
                  value={totalInvestedText}
                  onChangeText={(t) =>
                    setTotalInvestedText(t.replace(/[^0-9]/g, ''))
                  }
                  placeholder="0"
                  placeholderTextColor={Colors.inkMuted}
                  keyboardType="number-pad"
                />
              </View>
              <View style={[styles.fieldBlock, { width: 120 }]}>
                <Text style={styles.fieldLabel}>已扣款次數</Text>
                <TextInput
                  style={styles.textInput}
                  value={investedCountText}
                  onChangeText={(t) =>
                    setInvestedCountText(t.replace(/[^0-9]/g, ''))
                  }
                  placeholder="0"
                  placeholderTextColor={Colors.inkMuted}
                  keyboardType="number-pad"
                />
              </View>
            </View>

            <View style={styles.fieldRow}>
              <View style={[styles.fieldBlock, { flex: 1 }]}>
                <Text style={styles.fieldLabel}>券商 / 平台（選填）</Text>
                <TextInput
                  style={styles.textInput}
                  value={broker}
                  onChangeText={setBroker}
                  placeholder="例：永豐大戶投、國泰"
                  placeholderTextColor={Colors.inkMuted}
                />
              </View>
              <View style={[styles.fieldBlock, { flex: 1 }]}>
                <Text style={styles.fieldLabel}>備註（選填）</Text>
                <TextInput
                  style={styles.textInput}
                  value={note}
                  onChangeText={setNote}
                  placeholder="例：長期存股、退休金"
                  placeholderTextColor={Colors.inkMuted}
                />
              </View>
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
};

const styles = StyleSheet.create({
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
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: 999,
  },
  addBtnText: {
    color: '#0F172A',
    fontSize: 13,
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
  planCard: {
    flexDirection: 'row',
    backgroundColor: Colors.surface,
    borderRadius: 16,
    marginBottom: 12,
    overflow: 'hidden',
    ...Shadows.card,
  },
  planCardPaused: {
    opacity: 0.65,
  },
  accentBar: {
    width: 5,
    backgroundColor: Colors.primary,
  },
  planBody: {
    flex: 1,
    padding: 14,
  },
  topRow: {
    marginBottom: 8,
    gap: 4,
  },
  titleLine: {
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
  planName: {
    fontSize: 16,
    fontWeight: '700',
    color: Colors.ink,
    flex: 1,
  },
  brokerPill: {
    backgroundColor: Colors.surfaceMuted,
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 6,
  },
  brokerText: {
    fontSize: 11,
    fontWeight: '600',
    color: Colors.inkSecondary,
  },
  planMeta: {
    fontSize: 12,
    color: Colors.inkSecondary,
  },
  priceRow: {
    marginBottom: 12,
  },
  monthlyPrice: {
    fontSize: 20,
    fontWeight: '800',
    color: Colors.ink,
    fontVariant: ['tabular-nums'],
  },
  priceUnit: {
    fontSize: 13,
    fontWeight: '500',
    color: Colors.inkSecondary,
  },
  subHint: {
    fontSize: 12,
    color: Colors.inkMuted,
    marginTop: 2,
    fontVariant: ['tabular-nums'],
  },
  actionsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: Colors.border,
    paddingTop: 10,
  },
  logBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: Colors.primaryLight,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 10,
  },
  logBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: Colors.primaryDark,
  },
  rightTools: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  iconBtn: {
    padding: 4,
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
  previewBanner: {
    backgroundColor: Colors.cardDark,
    borderRadius: 12,
    padding: 12,
    marginBottom: 14,
  },
  previewLabel: {
    color: '#94A3B8',
    fontSize: 11,
    marginBottom: 2,
  },
  previewVal: {
    color: '#5EEAD4',
    fontSize: 15,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  dayPresetsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 8,
  },
  dayChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: Colors.surfaceMuted,
  },
  dayChipActive: {
    backgroundColor: Colors.primary,
  },
  dayChipText: {
    fontSize: 12,
    fontWeight: '600',
    color: Colors.inkSecondary,
  },
  dayChipTextActive: {
    color: '#FFFFFF',
    fontWeight: '700',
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
  ongoingTipBox: {
    backgroundColor: Colors.primaryLight,
    borderRadius: 12,
    padding: 11,
    marginBottom: 14,
  },
  ongoingTipText: {
    fontSize: 12,
    color: Colors.primaryDark,
    lineHeight: 18,
  },
  archiveSection: {
    marginTop: 8,
    marginBottom: 16,
  },
  archiveHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 10,
    paddingHorizontal: 4,
  },
  archiveHeaderText: {
    fontSize: 13,
    fontWeight: '700',
    color: Colors.inkMuted,
  },
  archivedCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: Colors.surface,
    borderRadius: 14,
    padding: 12,
    marginBottom: 8,
    opacity: 0.85,
    ...Shadows.card,
  },
  stoppedPill: {
    backgroundColor: Colors.surfaceMuted,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
  stoppedPillText: {
    fontSize: 11,
    fontWeight: '700',
    color: Colors.inkSecondary,
  },
  archivedName: {
    fontSize: 14,
    fontWeight: '700',
    color: Colors.ink,
    flex: 1,
  },
  archivedMeta: {
    fontSize: 12,
    color: Colors.inkMuted,
    marginTop: 4,
  },
  resumeBtn: {
    backgroundColor: Colors.primaryLight,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },
  resumeBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: Colors.primaryDark,
  },
});
