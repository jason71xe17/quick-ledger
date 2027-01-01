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
import {
  FIXED_INCOME_TYPES,
  FIXED_INCOME_TYPE_MAP,
} from '../constants/categories';
import {
  addFixedIncome,
  deleteFixedIncome,
  fixedIncomeMonthlyEquivalent,
  getAllFixedIncomes,
  logFixedIncomeReceipt,
  renewFixedIncome,
  settleFixedIncome,
  toggleFixedIncomeActive,
  updateFixedIncome,
} from '../db/database';
import { Colors, Shadows, formatCurrency } from '../theme';
import {
  FixedIncome,
  FixedIncomeCycle,
  FixedIncomeType,
} from '../types';
import { getDaysUntil, getLocalDateString, isValidDateString } from '../utils/date';

interface FixedIncomeSectionProps {
  dataVersion: number;
  onDataChanged: () => void;
}

const CYCLE_OPTIONS: Array<{ key: FixedIncomeCycle; label: string }> = [
  { key: 'monthly', label: '月收' },
  { key: 'quarterly', label: '季收' },
  { key: 'semiannual', label: '半年收' },
  { key: 'yearly', label: '年收' },
];

const CYCLE_LABEL_MAP: Record<FixedIncomeCycle, string> = {
  monthly: '每月',
  quarterly: '每季',
  semiannual: '每半年',
  yearly: '每年',
};

function addMonthsToDateStr(baseDateStr: string, monthsToAdd: number): string {
  const parts = isValidDateString(baseDateStr)
    ? baseDateStr.split('-').map(Number)
    : getLocalDateString().split('-').map(Number);
  const d = new Date(parts[0], parts[1] - 1, parts[2]);
  d.setMonth(d.getMonth() + monthsToAdd);
  // 租約通常為「起租日 + N 個月 - 1 天」，例如 2026-01-01 一年期為 2026-12-31
  d.setDate(d.getDate() - 1);
  return getLocalDateString(d);
}

function addMonthsExactDateStr(baseDateStr: string, monthsToAdd: number): string {
  const parts = isValidDateString(baseDateStr)
    ? baseDateStr.split('-').map(Number)
    : getLocalDateString().split('-').map(Number);
  const d = new Date(parts[0], parts[1] - 1, parts[2]);
  d.setMonth(d.getMonth() + monthsToAdd);
  return getLocalDateString(d);
}

function describeRemainingTerm(endDate: string): {
  label: string;
  expiringSoon: boolean;
  expired: boolean;
} {
  if (!endDate || !isValidDateString(endDate)) {
    return { label: '無期限持續中', expiringSoon: false, expired: false };
  }
  const days = getDaysUntil(endDate);
  if (days < 0) {
    return {
      label: `已到期 ${Math.abs(days)} 天（${endDate}）`,
      expiringSoon: true,
      expired: true,
    };
  }
  if (days <= 30) {
    return {
      label: `剩 ${days} 天到期（${endDate}）`,
      expiringSoon: true,
      expired: false,
    };
  }
  const months = Math.max(1, Math.round(days / 30.4));
  return {
    label: `剩約 ${months} 個月（至 ${endDate}）`,
    expiringSoon: false,
    expired: false,
  };
}

export const FixedIncomeSection: React.FC<FixedIncomeSectionProps> = ({
  dataVersion,
  onDataChanged,
}) => {
  const [items, setItems] = useState<FixedIncome[]>([]);
  const [modalVisible, setModalVisible] = useState(false);
  const [editingItem, setEditingItem] = useState<FixedIncome | null>(null);
  const [showArchived, setShowArchived] = useState(false);

  // Add / Edit Form
  const [incomeType, setIncomeType] = useState<FixedIncomeType>('rent_house');
  const [name, setName] = useState('');
  const [amountText, setAmountText] = useState('');
  const [cycle, setCycle] = useState<FixedIncomeCycle>('monthly');
  const [payDayText, setPayDayText] = useState('5');
  const [startDateText, setStartDateText] = useState(getLocalDateString());
  const [endDateText, setEndDateText] = useState('');
  const [depositText, setDepositText] = useState('');
  const [receivedCountText, setReceivedCountText] = useState('0');
  const [totalReceivedText, setTotalReceivedText] = useState('0');
  const [note, setNote] = useState('');

  // Contract Lifecycle Modal (Renew / Early Termination Settlement / Normal End)
  const [contractItem, setContractItem] = useState<FixedIncome | null>(null);
  const [contractTab, setContractTab] = useState<'terminate' | 'renew' | 'end'>(
    'terminate'
  );
  const [endedAtText, setEndedAtText] = useState(getLocalDateString());
  const [proratedText, setProratedText] = useState('0');
  const [penaltyText, setPenaltyText] = useState('0');
  const [utilityDeductText, setUtilityDeductText] = useState('0');
  const [logSettlementIncome, setLogSettlementIncome] = useState(true);
  const [renewEndDateText, setRenewEndDateText] = useState('');
  const [renewAmountText, setRenewAmountText] = useState('');

  const loadData = useCallback(async () => {
    const rows = await getAllFixedIncomes();
    setItems(rows);
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData, dataVersion]);

  const { ongoingItems, archivedItems } = useMemo(() => {
    const ongoing: FixedIncome[] = [];
    const archived: FixedIncome[] = [];
    for (const item of items) {
      if (item.status === 'ended' || item.status === 'terminated_early') {
        archived.push(item);
      } else {
        ongoing.push(item);
      }
    }
    return { ongoingItems: ongoing, archivedItems: archived };
  }, [items]);

  const summary = useMemo(() => {
    const active = ongoingItems.filter(
      (i) => i.is_active === 1 && i.status === 'active'
    );
    const monthlyTotal = active.reduce(
      (acc, i) => acc + fixedIncomeMonthlyEquivalent(i.amount, i.cycle),
      0
    );
    const depositTotal = ongoingItems.reduce((acc, i) => acc + (i.deposit || 0), 0);
    const expiringCount = active.filter(
      (i) => describeRemainingTerm(i.end_date).expiringSoon
    ).length;
    return {
      activeCount: active.length,
      monthlyTotal,
      yearlyTotal: monthlyTotal * 12,
      depositTotal,
      expiringCount,
    };
  }, [ongoingItems]);

  const openAddModal = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    const today = getLocalDateString();
    setEditingItem(null);
    setIncomeType('rent_house');
    setName('');
    setAmountText('');
    setCycle('monthly');
    setPayDayText('5');
    setStartDateText(today);
    setEndDateText(addMonthsToDateStr(today, 12));
    setDepositText('');
    setReceivedCountText('0');
    setTotalReceivedText('0');
    setNote('');
    setModalVisible(true);
  };

  const openEditModal = (item: FixedIncome) => {
    Haptics.selectionAsync();
    setEditingItem(item);
    setIncomeType(item.income_type);
    setName(item.name);
    setAmountText(String(Math.round(item.amount)));
    setCycle(item.cycle);
    setPayDayText(String(item.pay_day));
    setStartDateText(item.start_date || getLocalDateString());
    setEndDateText(item.end_date || '');
    setDepositText(item.deposit > 0 ? String(Math.round(item.deposit)) : '');
    setReceivedCountText(String(item.received_count ?? 0));
    setTotalReceivedText(String(Math.round(item.total_received ?? 0)));
    setNote(item.note ?? '');
    setModalVisible(true);
  };

  const openContractModal = (item: FixedIncome) => {
    Haptics.selectionAsync();
    const today = getLocalDateString();
    const monthlyAmt = Math.round(
      fixedIncomeMonthlyEquivalent(item.amount, item.cycle)
    );
    setContractItem(item);
    setContractTab('terminate');
    setEndedAtText(today);
    setProratedText('0');
    setPenaltyText(
      item.deposit > 0 ? String(Math.min(item.deposit, monthlyAmt)) : '0'
    );
    setUtilityDeductText('0');
    setLogSettlementIncome(true);
    const baseRenew =
      item.end_date && isValidDateString(item.end_date) ? item.end_date : today;
    setRenewEndDateText(addMonthsExactDateStr(baseRenew, 12));
    setRenewAmountText(String(Math.round(item.amount)));
  };

  const handleSave = async () => {
    if (!name.trim()) {
      Alert.alert('請輸入名稱', '例：板橋套房出租、B2 平面車位出租');
      return;
    }
    const amount = Number(amountText);
    if (!Number.isFinite(amount) || amount <= 0) {
      Alert.alert('請輸入有效金額', '每期收入金額需大於 0');
      return;
    }
    const payDay = Math.min(31, Math.max(1, Math.round(Number(payDayText) || 5)));
    const startDate = isValidDateString(startDateText.trim())
      ? startDateText.trim()
      : getLocalDateString();
    const endDate = endDateText.trim();
    if (endDate && !isValidDateString(endDate)) {
      Alert.alert('到期日格式錯誤', '請輸入 YYYY-MM-DD 格式，或留空表示無期限。');
      return;
    }
    const deposit = Math.max(0, Math.round(Number(depositText) || 0));
    const receivedCount = Math.max(0, Math.round(Number(receivedCountText) || 0));
    const totalReceived = Math.max(0, Math.round(Number(totalReceivedText) || 0));

    if (editingItem) {
      await updateFixedIncome(editingItem.id, {
        name,
        income_type: incomeType,
        amount,
        cycle,
        pay_day: payDay,
        start_date: startDate,
        end_date: endDate,
        deposit,
        received_count: receivedCount,
        total_received: totalReceived,
        note,
      });
    } else {
      await addFixedIncome({
        name,
        income_type: incomeType,
        amount,
        cycle,
        pay_day: payDay,
        start_date: startDate,
        end_date: endDate,
        deposit,
        received_count: receivedCount,
        total_received: totalReceived,
        note,
      });
    }
    await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    setModalVisible(false);
    onDataChanged();
  };

  const handleLogReceipt = (item: FixedIncome) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    Alert.alert(
      '記錄本期入帳？',
      `將「${item.name}」+${formatCurrency(item.amount)} 寫入本月收入明細，並累計已收期數 +1。`,
      [
        { text: '取消', style: 'cancel' },
        {
          text: '確定入帳',
          onPress: async () => {
            await logFixedIncomeReceipt(item);
            await Haptics.notificationAsync(
              Haptics.NotificationFeedbackType.Success
            );
            onDataChanged();
          },
        },
      ]
    );
  };

  const handleToggleActive = async (item: FixedIncome, next: boolean) => {
    Haptics.selectionAsync();
    await toggleFixedIncomeActive(item.id, next);
    onDataChanged();
  };

  const handleDelete = (item: FixedIncome) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    Alert.alert(
      '刪除這筆固定收入？',
      `確定刪除「${item.name}」？（已記入消費明細的歷史收入不會被刪除）`,
      [
        { text: '取消', style: 'cancel' },
        {
          text: '刪除',
          style: 'destructive',
          onPress: async () => {
            await deleteFixedIncome(item.id);
            onDataChanged();
          },
        },
      ]
    );
  };

  const handleCalcProrated = () => {
    if (!contractItem) return;
    const targetDate = isValidDateString(endedAtText.trim())
      ? endedAtText.trim()
      : getLocalDateString();
    const [y, m, d] = targetDate.split('-').map(Number);
    const daysInMonth = new Date(y, m, 0).getDate();
    const monthly = fixedIncomeMonthlyEquivalent(
      contractItem.amount,
      contractItem.cycle
    );
    const prorated = Math.round((monthly * d) / daysInMonth);
    Haptics.selectionAsync();
    setProratedText(String(prorated));
  };

  const settlementPreview = useMemo(() => {
    if (!contractItem) return null;
    const deposit = Math.max(0, Math.round(contractItem.deposit || 0));
    const prorated =
      contractTab === 'terminate'
        ? Math.max(0, Math.round(Number(proratedText) || 0))
        : 0;
    const penalty =
      contractTab === 'terminate'
        ? Math.max(0, Math.round(Number(penaltyText) || 0))
        : 0;
    const utility = Math.max(0, Math.round(Number(utilityDeductText) || 0));
    const refundDeposit = deposit - penalty - utility;
    const extraIncome = penalty + prorated;
    const finalTotalReceived =
      Math.round(contractItem.total_received || 0) + extraIncome;
    return {
      deposit,
      prorated,
      penalty,
      utility,
      refundDeposit,
      extraIncome,
      finalTotalReceived,
    };
  }, [contractItem, contractTab, proratedText, penaltyText, utilityDeductText]);

  const handleConfirmContractAction = async () => {
    if (!contractItem) return;

    if (contractTab === 'renew') {
      const nextAmt = Number(renewAmountText);
      if (!Number.isFinite(nextAmt) || nextAmt <= 0) {
        Alert.alert('請輸入續約金額', '金額需大於 0');
        return;
      }
      if (renewEndDateText.trim() && !isValidDateString(renewEndDateText.trim())) {
        Alert.alert('日期格式錯誤', '新到期日請輸入 YYYY-MM-DD（或留空為無期限）');
        return;
      }
      await renewFixedIncome(contractItem.id, renewEndDateText.trim(), nextAmt);
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setContractItem(null);
      onDataChanged();
      Alert.alert(
        '續約完成',
        `「${contractItem.name}」已更新為 ${formatCurrency(nextAmt)}，到期日：${
          renewEndDateText.trim() || '無期限'
        }`
      );
      return;
    }

    if (!settlementPreview) return;
    const endDay = isValidDateString(endedAtText.trim())
      ? endedAtText.trim()
      : getLocalDateString();
    const isEarly = contractTab === 'terminate';
    const refundLabel =
      settlementPreview.refundDeposit >= 0
        ? `退還押金 ${formatCurrency(settlementPreview.refundDeposit)}`
        : `房客補繳 ${formatCurrency(Math.abs(settlementPreview.refundDeposit))}`;
    const parts = [refundLabel];
    if (settlementPreview.penalty > 0) {
      parts.push(`違約金 ${formatCurrency(settlementPreview.penalty)}`);
    }
    if (settlementPreview.prorated > 0) {
      parts.push(`比例尾款 ${formatCurrency(settlementPreview.prorated)}`);
    }
    if (settlementPreview.utility > 0) {
      parts.push(`水電修繕扣 ${formatCurrency(settlementPreview.utility)}`);
    }

    await settleFixedIncome(contractItem, {
      status: isEarly ? 'terminated_early' : 'ended',
      endedAt: endDay,
      penaltyAmount: settlementPreview.penalty,
      proratedAmount: settlementPreview.prorated,
      utilityDeduction: settlementPreview.utility,
      refundDeposit: settlementPreview.refundDeposit,
      logSettlementIncome,
      settlementNote: parts.join(' · '),
    });
    await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    setContractItem(null);
    onDataChanged();
  };

  return (
    <View>
      {/* Fixed Income Hero Summary */}
      <View style={styles.heroCard}>
        <View style={styles.heroTopRow}>
          <View>
            <Text style={styles.heroLabel}>每月固定被動收入</Text>
            <Text style={styles.heroAmount}>
              +{formatCurrency(summary.monthlyTotal)}
            </Text>
          </View>
          <View style={styles.heroBadge}>
            <Text style={styles.heroBadgeText}>
              {summary.activeCount} 份合約
            </Text>
          </View>
        </View>

        <View style={styles.heroMetaRow}>
          <Text style={styles.heroMetaText}>
            年化預估 +{formatCurrency(summary.yearlyTotal)}
          </Text>
          <Text style={styles.heroMetaDot}>·</Text>
          <Text style={styles.heroMetaText}>
            押金保管 {formatCurrency(summary.depositTotal)}
          </Text>
        </View>

        {summary.expiringCount > 0 ? (
          <View style={styles.expiringBanner}>
            <Ionicons name="time-outline" size={14} color="#FDE68A" />
            <Text style={styles.expiringBannerText}>
              有 {summary.expiringCount} 份租約將於 30 天內到期，記得確認續約！
            </Text>
          </View>
        ) : null}
      </View>

      {/* Section Header */}
      <View style={styles.sectionHeader}>
        <Text style={styles.sectionTitle}>進行中固定收入</Text>
        <Pressable style={styles.addBtn} onPress={openAddModal}>
          <Ionicons name="add" size={16} color="#FFFFFF" />
          <Text style={styles.addBtnText}>新增固定收入</Text>
        </Pressable>
      </View>

      {/* Ongoing Fixed Income Cards */}
      {ongoingItems.length === 0 ? (
        <View style={styles.emptyCard}>
          <Ionicons name="home-outline" size={38} color={Colors.inkMuted} />
          <Text style={styles.emptyTitle}>還沒有設定固定收入</Text>
          <Text style={styles.emptyDesc}>
            可記錄房租收入、車位出租、店面租金等，支援租約期限提醒、續約與提前解約押金結算。
          </Text>
          <Pressable style={styles.emptyAddBtn} onPress={openAddModal}>
            <Text style={styles.emptyAddBtnText}>新增第一筆固定收入</Text>
          </Pressable>
        </View>
      ) : (
        ongoingItems.map((item) => {
          const typeCfg =
            FIXED_INCOME_TYPE_MAP[item.income_type] ?? FIXED_INCOME_TYPES[0];
          const term = describeRemainingTerm(item.end_date);
          const monthlyEq = fixedIncomeMonthlyEquivalent(
            item.amount,
            item.cycle
          );
          const isPaused = item.is_active !== 1;

          return (
            <View
              key={item.id}
              style={[styles.card, isPaused && styles.cardInactive]}
            >
              <View style={styles.cardTopRow}>
                <View style={styles.cardTitleLeft}>
                  <View
                    style={[
                      styles.iconCircle,
                      { backgroundColor: `${typeCfg.color}18` },
                    ]}
                  >
                    <Ionicons
                      name={typeCfg.icon as keyof typeof Ionicons.glyphMap}
                      size={18}
                      color={typeCfg.color}
                    />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.cardTitle} numberOfLines={1}>
                      {item.name}
                    </Text>
                    <Text style={styles.cardMeta}>
                      {typeCfg.label} · {CYCLE_LABEL_MAP[item.cycle]} {item.pay_day}{' '}
                      號入帳
                    </Text>
                  </View>
                </View>

                <View style={{ alignItems: 'flex-end' }}>
                  <Text style={styles.cardAmount}>
                    +{formatCurrency(item.amount)}
                  </Text>
                  {item.cycle !== 'monthly' ? (
                    <Text style={styles.cardAmountSub}>
                      月均 +{formatCurrency(monthlyEq)}
                    </Text>
                  ) : null}
                </View>
              </View>

              {/* Lease term & deposit strip */}
              <View style={styles.infoStrip}>
                <View
                  style={[
                    styles.termPill,
                    term.expiringSoon && styles.termPillWarn,
                  ]}
                >
                  <Ionicons
                    name={term.expiringSoon ? 'alert-circle' : 'calendar-outline'}
                    size={12}
                    color={term.expiringSoon ? '#B45309' : Colors.primaryDark}
                  />
                  <Text
                    style={[
                      styles.termPillText,
                      term.expiringSoon && { color: '#B45309' },
                    ]}
                  >
                    {term.label}
                  </Text>
                </View>
                {item.deposit > 0 ? (
                  <View style={styles.depositPill}>
                    <Text style={styles.depositPillText}>
                      押金 {formatCurrency(item.deposit)}
                    </Text>
                  </View>
                ) : null}
              </View>

              <Text style={styles.statsLine}>
                已入帳 {item.received_count} 期 · 累計實收{' '}
                {formatCurrency(item.total_received)}
                {item.note ? ` · ${item.note}` : ''}
              </Text>

              {/* Card Actions */}
              <View style={styles.cardFooter}>
                <View style={styles.actionBtnGroup}>
                  <Pressable
                    style={({ pressed }) => [
                      styles.logBtn,
                      pressed && { opacity: 0.8 },
                    ]}
                    onPress={() => handleLogReceipt(item)}
                  >
                    <Ionicons
                      name="checkmark-circle-outline"
                      size={14}
                      color={Colors.success}
                    />
                    <Text style={styles.logBtnText}>已入帳 +1</Text>
                  </Pressable>

                  <Pressable
                    style={({ pressed }) => [
                      styles.manageBtn,
                      pressed && { opacity: 0.8 },
                    ]}
                    onPress={() => openContractModal(item)}
                  >
                    <Ionicons
                      name="document-text-outline"
                      size={14}
                      color={Colors.primaryDark}
                    />
                    <Text style={styles.manageBtnText}>續約 / 解約結算</Text>
                  </Pressable>
                </View>

                <View style={styles.iconActions}>
                  <Switch
                    value={item.is_active === 1}
                    onValueChange={(v) => handleToggleActive(item, v)}
                    trackColor={{ false: '#CBD5E1', true: '#5EEAD4' }}
                    thumbColor={item.is_active === 1 ? Colors.primary : '#F8FAFC'}
                  />
                  <Pressable
                    style={styles.iconBtn}
                    onPress={() => openEditModal(item)}
                    hitSlop={8}
                  >
                    <Ionicons
                      name="create-outline"
                      size={17}
                      color={Colors.inkSecondary}
                    />
                  </Pressable>
                  <Pressable
                    style={styles.iconBtn}
                    onPress={() => handleDelete(item)}
                    hitSlop={8}
                  >
                    <Ionicons
                      name="trash-outline"
                      size={17}
                      color={Colors.inkMuted}
                    />
                  </Pressable>
                </View>
              </View>
            </View>
          );
        })
      )}

      {/* Archived / Settled Contracts */}
      {archivedItems.length > 0 ? (
        <View style={styles.archivedSection}>
          <Pressable
            style={styles.archivedToggle}
            onPress={() => {
              Haptics.selectionAsync();
              setShowArchived((v) => !v);
            }}
          >
            <Text style={styles.archivedToggleText}>
              歷史合約／已解約結算（{archivedItems.length}）
            </Text>
            <Ionicons
              name={showArchived ? 'chevron-up' : 'chevron-down'}
              size={16}
              color={Colors.inkSecondary}
            />
          </Pressable>

          {showArchived
            ? archivedItems.map((item) => {
                const isEarly = item.status === 'terminated_early';
                return (
                  <View key={item.id} style={styles.archivedCard}>
                    <View style={{ flex: 1 }}>
                      <View style={styles.archivedTopLine}>
                        <View
                          style={[
                            styles.archivedBadge,
                            {
                              backgroundColor: isEarly ? '#FEF3C7' : '#D1FAE5',
                            },
                          ]}
                        >
                          <Text
                            style={[
                              styles.archivedBadgeText,
                              {
                                color: isEarly ? '#B45309' : '#059669',
                              },
                            ]}
                          >
                            {isEarly ? '提早解約' : '到期結清'}
                          </Text>
                        </View>
                        <Text style={styles.archivedName} numberOfLines={1}>
                          {item.name}
                        </Text>
                      </View>
                      <Text style={styles.archivedMeta}>
                        實收總計 {formatCurrency(item.total_received)} ·{' '}
                        {item.received_count} 期
                        {item.ended_at ? ` · 結束於 ${item.ended_at}` : ''}
                      </Text>
                      {item.settlement_note ? (
                        <Text style={styles.archivedSettleNote}>
                          結算：{item.settlement_note}
                        </Text>
                      ) : null}
                    </View>
                    <Pressable
                      style={styles.iconBtn}
                      onPress={() => handleDelete(item)}
                      hitSlop={8}
                    >
                      <Ionicons
                        name="trash-outline"
                        size={17}
                        color={Colors.inkMuted}
                      />
                    </Pressable>
                  </View>
                );
              })
            : null}
        </View>
      ) : null}

      {/* Add / Edit Modal */}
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
              {editingItem ? '編輯固定收入' : '新增固定收入'}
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
            <View style={styles.fieldBlock}>
              <Text style={styles.fieldLabel}>收入類型</Text>
              <View style={styles.typeGrid}>
                {FIXED_INCOME_TYPES.map((t) => {
                  const active = incomeType === t.key;
                  return (
                    <Pressable
                      key={t.key}
                      style={[
                        styles.typeOption,
                        active && {
                          backgroundColor: `${t.color}18`,
                          borderColor: t.color,
                        },
                      ]}
                      onPress={() => {
                        Haptics.selectionAsync();
                        setIncomeType(t.key);
                      }}
                    >
                      <Ionicons
                        name={t.icon as keyof typeof Ionicons.glyphMap}
                        size={16}
                        color={active ? t.color : Colors.inkSecondary}
                      />
                      <Text
                        style={[
                          styles.typeOptionText,
                          active && { color: t.color, fontWeight: '700' },
                        ]}
                      >
                        {t.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            <View style={styles.fieldBlock}>
              <Text style={styles.fieldLabel}>名稱／物件</Text>
              <TextInput
                style={styles.textInput}
                value={name}
                onChangeText={setName}
                placeholder="例：板橋套房出租、B2 平面車位"
                placeholderTextColor={Colors.inkMuted}
              />
            </View>

            <View style={styles.fieldRow}>
              <View style={[styles.fieldBlock, { flex: 1.4 }]}>
                <Text style={styles.fieldLabel}>每期金額 (NT$)</Text>
                <TextInput
                  style={styles.textInput}
                  value={amountText}
                  onChangeText={(t) => setAmountText(t.replace(/[^0-9]/g, ''))}
                  placeholder="例：15000"
                  placeholderTextColor={Colors.inkMuted}
                  keyboardType="number-pad"
                />
              </View>
              <View style={[styles.fieldBlock, { flex: 0.9 }]}>
                <Text style={styles.fieldLabel}>每月收款日</Text>
                <TextInput
                  style={styles.textInput}
                  value={payDayText}
                  onChangeText={(t) => setPayDayText(t.replace(/[^0-9]/g, ''))}
                  placeholder="5"
                  placeholderTextColor={Colors.inkMuted}
                  keyboardType="number-pad"
                  maxLength={2}
                />
              </View>
            </View>

            <View style={styles.fieldBlock}>
              <Text style={styles.fieldLabel}>入帳週期</Text>
              <View style={styles.chipsRow}>
                {CYCLE_OPTIONS.map((c) => {
                  const active = cycle === c.key;
                  return (
                    <Pressable
                      key={c.key}
                      style={[styles.chip, active && styles.chipActive]}
                      onPress={() => {
                        Haptics.selectionAsync();
                        setCycle(c.key);
                      }}
                    >
                      <Text
                        style={[
                          styles.chipText,
                          active && styles.chipTextActive,
                        ]}
                      >
                        {c.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            {/* Lease Term */}
            <View style={styles.fieldBlock}>
              <Text style={styles.fieldLabel}>租約／合約期限（快捷設定）</Text>
              <View style={styles.chipsRow}>
                {[
                  { label: '無期限', months: 0 },
                  { label: '6個月', months: 6 },
                  { label: '1年', months: 12 },
                  { label: '2年', months: 24 },
                  { label: '3年', months: 36 },
                ].map((opt) => (
                  <Pressable
                    key={opt.label}
                    style={[
                      styles.chip,
                      opt.months === 0 && endDateText === '' && styles.chipActive,
                    ]}
                    onPress={() => {
                      Haptics.selectionAsync();
                      if (opt.months === 0) {
                        setEndDateText('');
                      } else {
                        setEndDateText(
                          addMonthsToDateStr(startDateText, opt.months)
                        );
                      }
                    }}
                  >
                    <Text
                      style={[
                        styles.chipText,
                        opt.months === 0 &&
                          endDateText === '' &&
                          styles.chipTextActive,
                      ]}
                    >
                      {opt.label}
                    </Text>
                  </Pressable>
                ))}
              </View>

              <View style={[styles.fieldRow, { marginTop: 6 }]}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.subFieldLabel}>起租／起始日</Text>
                  <TextInput
                    style={styles.textInput}
                    value={startDateText}
                    onChangeText={setStartDateText}
                    placeholder="YYYY-MM-DD"
                    placeholderTextColor={Colors.inkMuted}
                    maxLength={10}
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.subFieldLabel}>到期日（留空＝無期限）</Text>
                  <TextInput
                    style={styles.textInput}
                    value={endDateText}
                    onChangeText={setEndDateText}
                    placeholder="YYYY-MM-DD"
                    placeholderTextColor={Colors.inkMuted}
                    maxLength={10}
                  />
                </View>
              </View>
            </View>

            {/* Deposit */}
            <View style={styles.fieldBlock}>
              <View style={styles.labelWithAction}>
                <Text style={styles.fieldLabel}>
                  押金金額 (NT$，不計入月收、供解約結算)
                </Text>
                <Pressable
                  onPress={() => {
                    const monthly = Math.round(
                      fixedIncomeMonthlyEquivalent(
                        Number(amountText) || 0,
                        cycle
                      )
                    );
                    if (monthly > 0) {
                      Haptics.selectionAsync();
                      setDepositText(String(monthly * 2));
                    }
                  }}
                  hitSlop={8}
                >
                  <Text style={styles.calcLink}>帶入 2 個月</Text>
                </Pressable>
              </View>
              <TextInput
                style={styles.textInput}
                value={depositText}
                onChangeText={(t) => setDepositText(t.replace(/[^0-9]/g, ''))}
                placeholder="例：30000（無押金可留空）"
                placeholderTextColor={Colors.inkMuted}
                keyboardType="number-pad"
              />
            </View>

            {/* Ongoing history (optional) */}
            <View style={styles.fieldRow}>
              <View style={[styles.fieldBlock, { flex: 1 }]}>
                <Text style={styles.fieldLabel}>已收期數（接續舊約選填）</Text>
                <TextInput
                  style={styles.textInput}
                  value={receivedCountText}
                  onChangeText={(t) =>
                    setReceivedCountText(t.replace(/[^0-9]/g, ''))
                  }
                  placeholder="0"
                  placeholderTextColor={Colors.inkMuted}
                  keyboardType="number-pad"
                />
              </View>
              <View style={[styles.fieldBlock, { flex: 1 }]}>
                <Text style={styles.fieldLabel}>累計已收 (NT$，選填)</Text>
                <TextInput
                  style={styles.textInput}
                  value={totalReceivedText}
                  onChangeText={(t) =>
                    setTotalReceivedText(t.replace(/[^0-9]/g, ''))
                  }
                  placeholder="0"
                  placeholderTextColor={Colors.inkMuted}
                  keyboardType="number-pad"
                />
              </View>
            </View>

            <View style={styles.fieldBlock}>
              <Text style={styles.fieldLabel}>備註（選填）</Text>
              <TextInput
                style={styles.textInput}
                value={note}
                onChangeText={setNote}
                placeholder="例：王先生 0912-xxx-xxx、含管理費"
                placeholderTextColor={Colors.inkMuted}
              />
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </Modal>

      {/* Contract Lifecycle & Early Termination Settlement Modal */}
      <Modal
        visible={contractItem !== null}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setContractItem(null)}
      >
        <KeyboardAvoidingView
          style={styles.modalContainer}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <View style={styles.modalHeader}>
            <Pressable onPress={() => setContractItem(null)} hitSlop={10}>
              <Text style={styles.modalCancelText}>取消</Text>
            </Pressable>
            <Text style={styles.modalTitle} numberOfLines={1}>
              合約管理 · {contractItem?.name}
            </Text>
            <Pressable onPress={handleConfirmContractAction} hitSlop={10}>
              <Text style={styles.modalSaveText}>確認</Text>
            </Pressable>
          </View>

          <ScrollView
            style={styles.modalScroll}
            contentContainerStyle={styles.modalContent}
            keyboardShouldPersistTaps="handled"
          >
            {/* Mode Switch */}
            <View style={styles.contractTabs}>
              {(
                [
                  { key: 'terminate', label: '⚡ 提早解約結算' },
                  { key: 'renew', label: '🔄 一鍵續約' },
                  { key: 'end', label: '✅ 到期結清' },
                ] as const
              ).map((t) => (
                <Pressable
                  key={t.key}
                  style={[
                    styles.contractTabBtn,
                    contractTab === t.key && styles.contractTabBtnActive,
                  ]}
                  onPress={() => {
                    Haptics.selectionAsync();
                    setContractTab(t.key);
                  }}
                >
                  <Text
                    style={[
                      styles.contractTabText,
                      contractTab === t.key && styles.contractTabTextActive,
                    ]}
                  >
                    {t.label}
                  </Text>
                </Pressable>
              ))}
            </View>

            {contractTab === 'renew' ? (
              <>
                <View style={styles.fieldBlock}>
                  <Text style={styles.fieldLabel}>快捷延長租期</Text>
                  <View style={styles.chipsRow}>
                    {[
                      { label: '+6個月', months: 6 },
                      { label: '+1年', months: 12 },
                      { label: '+2年', months: 24 },
                      { label: '改為無期限', months: 0 },
                    ].map((opt) => (
                      <Pressable
                        key={opt.label}
                        style={styles.chip}
                        onPress={() => {
                          Haptics.selectionAsync();
                          if (opt.months === 0) {
                            setRenewEndDateText('');
                          } else {
                            const base =
                              contractItem?.end_date &&
                              isValidDateString(contractItem.end_date)
                                ? contractItem.end_date
                                : getLocalDateString();
                            setRenewEndDateText(
                              addMonthsExactDateStr(base, opt.months)
                            );
                          }
                        }}
                      >
                        <Text style={styles.chipText}>{opt.label}</Text>
                      </Pressable>
                    ))}
                  </View>
                </View>

                <View style={styles.fieldBlock}>
                  <Text style={styles.fieldLabel}>新到期日（留空＝無期限）</Text>
                  <TextInput
                    style={styles.textInput}
                    value={renewEndDateText}
                    onChangeText={setRenewEndDateText}
                    placeholder="YYYY-MM-DD"
                    placeholderTextColor={Colors.inkMuted}
                    maxLength={10}
                  />
                </View>

                <View style={styles.fieldBlock}>
                  <Text style={styles.fieldLabel}>續約後每期金額 (NT$)</Text>
                  <TextInput
                    style={styles.textInput}
                    value={renewAmountText}
                    onChangeText={(t) =>
                      setRenewAmountText(t.replace(/[^0-9]/g, ''))
                    }
                    keyboardType="number-pad"
                  />
                </View>
              </>
            ) : (
              <>
                <View style={styles.fieldBlock}>
                  <Text style={styles.fieldLabel}>
                    {contractTab === 'terminate' ? '實際解約日' : '到期結清日'}
                  </Text>
                  <TextInput
                    style={styles.textInput}
                    value={endedAtText}
                    onChangeText={setEndedAtText}
                    placeholder="YYYY-MM-DD"
                    placeholderTextColor={Colors.inkMuted}
                    maxLength={10}
                  />
                </View>

                {contractTab === 'terminate' ? (
                  <>
                    <View style={styles.fieldBlock}>
                      <View style={styles.labelWithAction}>
                        <Text style={styles.fieldLabel}>
                          最後一期按日比例尾款 (NT$)
                        </Text>
                        <Pressable onPress={handleCalcProrated} hitSlop={8}>
                          <Text style={styles.calcLink}>依解約日試算</Text>
                        </Pressable>
                      </View>
                      <TextInput
                        style={styles.textInput}
                        value={proratedText}
                        onChangeText={(t) =>
                          setProratedText(t.replace(/[^0-9]/g, ''))
                        }
                        placeholder="0"
                        placeholderTextColor={Colors.inkMuted}
                        keyboardType="number-pad"
                      />
                    </View>

                    <View style={styles.fieldBlock}>
                      <View style={styles.labelWithAction}>
                        <Text style={styles.fieldLabel}>
                          違約金／沒收押金 (NT$)
                        </Text>
                        <Pressable
                          onPress={() => {
                            if (!contractItem) return;
                            Haptics.selectionAsync();
                            const monthly = Math.round(
                              fixedIncomeMonthlyEquivalent(
                                contractItem.amount,
                                contractItem.cycle
                              )
                            );
                            setPenaltyText(String(monthly));
                          }}
                          hitSlop={8}
                        >
                          <Text style={styles.calcLink}>扣 1 個月租金</Text>
                        </Pressable>
                      </View>
                      <TextInput
                        style={styles.textInput}
                        value={penaltyText}
                        onChangeText={(t) =>
                          setPenaltyText(t.replace(/[^0-9]/g, ''))
                        }
                        placeholder="0"
                        placeholderTextColor={Colors.inkMuted}
                        keyboardType="number-pad"
                      />
                    </View>
                  </>
                ) : null}

                <View style={styles.fieldBlock}>
                  <Text style={styles.fieldLabel}>
                    水電／清潔／修繕扣款 (NT$，選填)
                  </Text>
                  <TextInput
                    style={styles.textInput}
                    value={utilityDeductText}
                    onChangeText={(t) =>
                      setUtilityDeductText(t.replace(/[^0-9]/g, ''))
                    }
                    placeholder="0"
                    placeholderTextColor={Colors.inkMuted}
                    keyboardType="number-pad"
                  />
                </View>

                {/* Live Settlement Summary Box */}
                {settlementPreview ? (
                  <View style={styles.settlementCard}>
                    <Text style={styles.settlementTitle}>結算試算明細</Text>
                    <View style={styles.settlementRow}>
                      <Text style={styles.settlementLabel}>原保管押金</Text>
                      <Text style={styles.settlementVal}>
                        {formatCurrency(settlementPreview.deposit)}
                      </Text>
                    </View>
                    {settlementPreview.penalty > 0 ? (
                      <View style={styles.settlementRow}>
                        <Text style={styles.settlementLabel}>－ 違約金沒收</Text>
                        <Text style={[styles.settlementVal, { color: Colors.warning }]}>
                          -{formatCurrency(settlementPreview.penalty)}
                        </Text>
                      </View>
                    ) : null}
                    {settlementPreview.utility > 0 ? (
                      <View style={styles.settlementRow}>
                        <Text style={styles.settlementLabel}>－ 水電／修繕扣款</Text>
                        <Text style={[styles.settlementVal, { color: Colors.danger }]}>
                          -{formatCurrency(settlementPreview.utility)}
                        </Text>
                      </View>
                    ) : null}
                    <View style={styles.settlementDivider} />
                    <View style={styles.settlementRow}>
                      <Text style={styles.settlementBoldLabel}>
                        {settlementPreview.refundDeposit >= 0
                          ? '應退還房客押金'
                          : '押金不足，房客需補繳'}
                      </Text>
                      <Text
                        style={[
                          styles.settlementBigVal,
                          {
                            color:
                              settlementPreview.refundDeposit >= 0
                                ? Colors.primary
                                : Colors.danger,
                          },
                        ]}
                      >
                        {formatCurrency(
                          Math.abs(settlementPreview.refundDeposit)
                        )}
                      </Text>
                    </View>
                    <View style={[styles.settlementRow, { marginTop: 4 }]}>
                      <Text style={styles.settlementLabel}>
                        本次實收（違約金＋尾款）
                      </Text>
                      <Text
                        style={[styles.settlementVal, { color: Colors.success }]}
                      >
                        +{formatCurrency(settlementPreview.extraIncome)}
                      </Text>
                    </View>
                    <View style={styles.settlementRow}>
                      <Text style={styles.settlementLabel}>本合約累計總實收</Text>
                      <Text style={styles.settlementVal}>
                        {formatCurrency(settlementPreview.finalTotalReceived)}
                      </Text>
                    </View>
                  </View>
                ) : null}

                {settlementPreview && settlementPreview.extraIncome > 0 ? (
                  <View style={styles.switchRow}>
                    <View style={{ flex: 1, marginRight: 10 }}>
                      <Text style={styles.switchTitle}>
                        同步記入本月收入明細
                      </Text>
                      <Text style={styles.switchSub}>
                        將本次違約金／尾款 +{formatCurrency(settlementPreview.extraIncome)} 自動寫入本月收入
                      </Text>
                    </View>
                    <Switch
                      value={logSettlementIncome}
                      onValueChange={setLogSettlementIncome}
                      trackColor={{ false: '#CBD5E1', true: '#5EEAD4' }}
                      thumbColor={
                        logSettlementIncome ? Colors.primary : '#F8FAFC'
                      }
                    />
                  </View>
                ) : null}
              </>
            )}

            <Pressable
              style={({ pressed }) => [
                styles.confirmBigBtn,
                contractTab === 'terminate' && { backgroundColor: '#D97706' },
                pressed && { opacity: 0.88 },
              ]}
              onPress={handleConfirmContractAction}
            >
              <Text style={styles.confirmBigBtnText}>
                {contractTab === 'renew'
                  ? '確定續約更新'
                  : contractTab === 'terminate'
                    ? '確定提早解約並封存'
                    : '確定到期結清並封存'}
              </Text>
            </Pressable>
          </ScrollView>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
};

const styles = StyleSheet.create({
  heroCard: {
    backgroundColor: '#064E3B',
    borderRadius: 22,
    padding: 18,
    marginBottom: 16,
    ...Shadows.floating,
  },
  heroTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
  },
  heroLabel: {
    color: '#A7F3D0',
    fontSize: 13,
    fontWeight: '600',
  },
  heroAmount: {
    color: '#FFFFFF',
    fontSize: 30,
    fontWeight: '800',
    marginTop: 4,
    fontVariant: ['tabular-nums'],
  },
  heroBadge: {
    backgroundColor: 'rgba(255,255,255,0.16)',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  heroBadgeText: {
    color: '#ECFDF5',
    fontSize: 12,
    fontWeight: '700',
  },
  heroMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 10,
  },
  heroMetaText: {
    color: '#D1FAE5',
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  heroMetaDot: {
    color: '#6EE7B7',
  },
  expiringBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 10,
    backgroundColor: 'rgba(217, 119, 6, 0.28)',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  expiringBannerText: {
    color: '#FEF3C7',
    fontSize: 12,
    fontWeight: '700',
    flex: 1,
  },
  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: Colors.ink,
  },
  addBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: Colors.primary,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
  },
  addBtnText: {
    color: '#FFFFFF',
    fontSize: 12.5,
    fontWeight: '700',
  },
  emptyCard: {
    backgroundColor: Colors.surface,
    borderRadius: 18,
    padding: 24,
    alignItems: 'center',
    ...Shadows.card,
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: Colors.ink,
    marginTop: 10,
  },
  emptyDesc: {
    fontSize: 12.5,
    color: Colors.inkMuted,
    textAlign: 'center',
    marginTop: 6,
    lineHeight: 18,
  },
  emptyAddBtn: {
    marginTop: 14,
    backgroundColor: Colors.primaryLight,
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 999,
  },
  emptyAddBtnText: {
    color: Colors.primaryDark,
    fontSize: 13,
    fontWeight: '700',
  },
  card: {
    backgroundColor: Colors.surface,
    borderRadius: 18,
    padding: 15,
    marginBottom: 12,
    ...Shadows.card,
  },
  cardInactive: {
    opacity: 0.62,
  },
  cardTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  cardTitleLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
  },
  iconCircle: {
    width: 38,
    height: 38,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: Colors.ink,
  },
  cardMeta: {
    fontSize: 12,
    color: Colors.inkMuted,
    marginTop: 2,
  },
  cardAmount: {
    fontSize: 16,
    fontWeight: '800',
    color: Colors.success,
    fontVariant: ['tabular-nums'],
  },
  cardAmountSub: {
    fontSize: 11,
    color: Colors.inkMuted,
    marginTop: 1,
    fontVariant: ['tabular-nums'],
  },
  infoStrip: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 10,
  },
  termPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: Colors.primaryLight,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 8,
  },
  termPillWarn: {
    backgroundColor: '#FEF3C7',
  },
  termPillText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: Colors.primaryDark,
  },
  depositPill: {
    backgroundColor: Colors.surfaceMuted,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 8,
  },
  depositPillText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: Colors.inkSecondary,
  },
  statsLine: {
    fontSize: 12,
    color: Colors.inkSecondary,
    marginTop: 8,
    lineHeight: 17,
  },
  cardFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 12,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: Colors.border,
    gap: 8,
  },
  actionBtnGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flex: 1,
    flexWrap: 'wrap',
  },
  logBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 8,
  },
  logBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: Colors.success,
  },
  manageBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: Colors.primaryLight,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 8,
  },
  manageBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: Colors.primaryDark,
  },
  iconActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  iconBtn: {
    padding: 5,
  },
  archivedSection: {
    marginTop: 8,
  },
  archivedToggle: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 10,
    paddingHorizontal: 4,
  },
  archivedToggleText: {
    fontSize: 13,
    fontWeight: '700',
    color: Colors.inkSecondary,
  },
  archivedCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Colors.surface,
    borderRadius: 14,
    padding: 12,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  archivedTopLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  archivedBadge: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
  archivedBadgeText: {
    fontSize: 10.5,
    fontWeight: '800',
  },
  archivedName: {
    fontSize: 14,
    fontWeight: '700',
    color: Colors.ink,
    flex: 1,
  },
  archivedMeta: {
    fontSize: 12,
    color: Colors.inkSecondary,
    marginTop: 3,
  },
  archivedSettleNote: {
    fontSize: 11.5,
    color: Colors.primaryDark,
    marginTop: 3,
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
    paddingVertical: 15,
    backgroundColor: Colors.surface,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: Colors.border,
  },
  modalTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: Colors.ink,
    maxWidth: '62%',
  },
  modalCancelText: {
    fontSize: 15,
    color: Colors.inkSecondary,
  },
  modalSaveText: {
    fontSize: 15,
    fontWeight: '800',
    color: Colors.primary,
  },
  modalScroll: {
    flex: 1,
  },
  modalContent: {
    padding: 16,
    paddingBottom: 36,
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
    fontWeight: '700',
    color: Colors.ink,
    marginBottom: 6,
  },
  subFieldLabel: {
    fontSize: 11.5,
    fontWeight: '600',
    color: Colors.inkSecondary,
    marginBottom: 5,
  },
  labelWithAction: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  calcLink: {
    fontSize: 12,
    fontWeight: '700',
    color: Colors.primary,
  },
  textInput: {
    backgroundColor: Colors.surface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: Colors.border,
    paddingHorizontal: 12,
    paddingVertical: 11,
    fontSize: 15,
    color: Colors.ink,
  },
  typeGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  typeOption: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.border,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 12,
  },
  typeOptionText: {
    fontSize: 13,
    color: Colors.inkSecondary,
  },
  chipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 7,
  },
  chip: {
    backgroundColor: Colors.surfaceMuted,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
  },
  chipActive: {
    backgroundColor: Colors.primary,
  },
  chipText: {
    fontSize: 12,
    fontWeight: '600',
    color: Colors.inkSecondary,
  },
  chipTextActive: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  contractTabs: {
    flexDirection: 'row',
    backgroundColor: Colors.surfaceMuted,
    borderRadius: 12,
    padding: 4,
    marginBottom: 16,
    gap: 4,
  },
  contractTabBtn: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 9,
    alignItems: 'center',
  },
  contractTabBtnActive: {
    backgroundColor: Colors.surface,
    ...Shadows.card,
  },
  contractTabText: {
    fontSize: 12,
    fontWeight: '600',
    color: Colors.inkSecondary,
  },
  contractTabTextActive: {
    color: Colors.primaryDark,
    fontWeight: '800',
  },
  settlementCard: {
    backgroundColor: Colors.surface,
    borderRadius: 16,
    padding: 14,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: '#99F6E4',
    ...Shadows.card,
  },
  settlementTitle: {
    fontSize: 13.5,
    fontWeight: '800',
    color: Colors.primaryDark,
    marginBottom: 10,
  },
  settlementRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 5,
  },
  settlementLabel: {
    fontSize: 12.5,
    color: Colors.inkSecondary,
  },
  settlementVal: {
    fontSize: 13,
    fontWeight: '700',
    color: Colors.ink,
    fontVariant: ['tabular-nums'],
  },
  settlementDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: Colors.border,
    marginVertical: 8,
  },
  settlementBoldLabel: {
    fontSize: 13.5,
    fontWeight: '800',
    color: Colors.ink,
  },
  settlementBigVal: {
    fontSize: 17,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Colors.surface,
    borderRadius: 14,
    padding: 12,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  switchTitle: {
    fontSize: 13.5,
    fontWeight: '700',
    color: Colors.ink,
  },
  switchSub: {
    fontSize: 11.5,
    color: Colors.inkMuted,
    marginTop: 2,
  },
  confirmBigBtn: {
    backgroundColor: Colors.primary,
    paddingVertical: 14,
    borderRadius: 14,
    alignItems: 'center',
    marginTop: 4,
  },
  confirmBigBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
  },
});
