import React, { useEffect, useMemo, useState } from 'react';
import {
  Alert,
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
import { Colors, Shadows, formatCurrency } from '../theme';
import { Loan, LoanRateChange } from '../types';
import {
  getLoanTermInfo,
  normalizeLoanRateSchedule,
  simulateLoanSchedule,
} from '../utils/finance';

interface LoanRateScheduleModalProps {
  loan: Loan | null;
  onClose: () => void;
  onSave: (payload: {
    loanId: number;
    totalMonths: number;
    rateSchedule: LoanRateChange[];
    applyImmediateRate: boolean;
    immediateRate: number;
    immediatePayment: number;
  }) => Promise<void>;
}

const QUICK_TOTAL_TERMS = [
  { label: '5年(60)', months: 60 },
  { label: '7年(84)', months: 84 },
  { label: '10年(120)', months: 120 },
  { label: '20年(240)', months: 240 },
  { label: '30年(360)', months: 360 },
  { label: '40年(480)', months: 480 },
];

const RATE_DELTA_CHIPS = [
  { label: '+半碼 (+0.125%)', delta: 0.125, up: true },
  { label: '+一碼 (+0.25%)', delta: 0.25, up: true },
  { label: '-半碼 (-0.125%)', delta: -0.125, up: false },
  { label: '-一碼 (-0.25%)', delta: -0.25, up: false },
];

function formatRate(rate: number): string {
  const rounded = Math.round(rate * 1000) / 1000;
  return `${rounded}%`;
}

export const LoanRateScheduleModal: React.FC<LoanRateScheduleModalProps> = ({
  loan,
  onClose,
  onSave,
}) => {
  const [totalMonthsText, setTotalMonthsText] = useState('');
  const [schedule, setSchedule] = useState<LoanRateChange[]>([]);
  const [startTermText, setStartTermText] = useState('');
  const [newRateText, setNewRateText] = useState('');
  const [rateNote, setRateNote] = useState('');
  const [showTable, setShowTable] = useState(false);
  const [showAllRows, setShowAllRows] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!loan) return;
    const { totalMonths, nextTerm } = getLoanTermInfo(loan);
    const normalized = normalizeLoanRateSchedule(loan.rate_schedule);
    setTotalMonthsText(String(totalMonths));
    setSchedule(normalized);
    setStartTermText(String(nextTerm));
    setNewRateText(String(loan.annual_rate));
    setRateNote('');
    setShowTable(false);
    setShowAllRows(false);
    setSaving(false);
  }, [loan]);

  const effectiveTotalMonths = useMemo(() => {
    if (!loan) return 1;
    const parsed = Math.round(Number(totalMonthsText) || 0);
    return Math.max(loan.remaining_months, parsed, 1);
  }, [loan, totalMonthsText]);

  const termInfo = useMemo(() => {
    if (!loan) return { totalMonths: 1, paidMonths: 0, nextTerm: 1 };
    return getLoanTermInfo({
      total_months: effectiveTotalMonths,
      remaining_months: loan.remaining_months,
    });
  }, [loan, effectiveTotalMonths]);

  // 計算即將新增的那一期之前，當下生效的參考利率（方便點 +半碼 / -半碼 自動加減）
  const referenceRateBeforeInputTerm = useMemo(() => {
    if (!loan) return 0;
    const targetTerm = Math.max(1, Math.round(Number(startTermText) || termInfo.nextTerm));
    let ref = loan.annual_rate;
    for (const item of schedule) {
      if (item.start_term < targetTerm) {
        ref = item.annual_rate;
      }
    }
    return ref;
  }, [loan, schedule, startTermText, termInfo.nextTerm]);

  const simulation = useMemo(() => {
    if (!loan) return null;
    return simulateLoanSchedule({
      remainingPrincipal: loan.remaining_principal,
      remainingMonths: loan.remaining_months,
      totalMonths: effectiveTotalMonths,
      baseAnnualRate: loan.annual_rate,
      currentMonthlyPayment: loan.monthly_payment,
      graceMonthsRemaining: loan.grace_months_remaining ?? 0,
      rateSchedule: schedule,
    });
  }, [loan, effectiveTotalMonths, schedule]);

  // 判斷是否有一筆 <= nextTerm 的調息點會立刻改變本期利率或月繳
  const immediateUpdateInfo = useMemo(() => {
    if (!loan || !simulation) {
      return { willUpdateNow: false, rate: 0, payment: 0 };
    }
    const hasImmediateRule = schedule.some(
      (r) => r.start_term <= termInfo.nextTerm
    );
    const rateDiff = Math.abs(simulation.immediateRate - loan.annual_rate) > 1e-6;
    const paymentDiff =
      Math.abs(simulation.immediatePayment - loan.monthly_payment) >= 1;
    return {
      willUpdateNow: hasImmediateRule && (rateDiff || paymentDiff),
      rate: simulation.immediateRate,
      payment: simulation.immediatePayment,
    };
  }, [loan, simulation, schedule, termInfo.nextTerm]);

  if (!loan || !simulation) return null;

  const handleApplyDeltaChip = (delta: number, label: string) => {
    Haptics.selectionAsync();
    const base =
      Number(newRateText) > 0 && Number.isFinite(Number(newRateText))
        ? Number(newRateText)
        : referenceRateBeforeInputTerm;
    const nextVal = Math.max(0, Math.round((base + delta) * 1000) / 1000);
    setNewRateText(String(nextVal));
    if (!rateNote.trim()) {
      setRateNote(delta > 0 ? `升息 ${label.split(' ')[0]}` : `降息 ${label.split(' ')[0]}`);
    }
  };

  const handleAddRule = () => {
    const startTerm = Math.round(Number(startTermText) || 0);
    const rate = Number(newRateText);
    if (startTerm < 1 || startTerm > effectiveTotalMonths) {
      Alert.alert(
        '請確認起始期數',
        `起始期數需介於第 1 期 ～ 第 ${effectiveTotalMonths} 期之間。`
      );
      return;
    }
    if (!Number.isFinite(rate) || rate < 0 || rate > 50) {
      Alert.alert('請確認年利率', '請輸入有效的年利率數值（例如 2.305）。');
      return;
    }

    const roundedRate = Math.round(rate * 10000) / 10000;
    const nextList = normalizeLoanRateSchedule([
      ...schedule.filter((r) => r.start_term !== startTerm),
      {
        id: `rc_${startTerm}_${Date.now()}`,
        start_term: startTerm,
        annual_rate: roundedRate,
        note: rateNote.trim(),
      },
    ]);

    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    setSchedule(nextList);
    // 貼心自動將下一筆預設期數往後推 12 期，方便連續設定多段升降息
    const suggestedNext = Math.min(effectiveTotalMonths, startTerm + 12);
    setStartTermText(String(suggestedNext));
    setNewRateText(String(roundedRate));
    setRateNote('');
  };

  const handleDeleteRule = (id: string) => {
    Haptics.selectionAsync();
    setSchedule((prev) => prev.filter((r) => r.id !== id));
  };

  const handleEditRule = (rule: LoanRateChange) => {
    Haptics.selectionAsync();
    setStartTermText(String(rule.start_term));
    setNewRateText(String(rule.annual_rate));
    setRateNote(rule.note ?? '');
  };

  const handleCommitSave = async () => {
    setSaving(true);
    try {
      await onSave({
        loanId: loan.id,
        totalMonths: effectiveTotalMonths,
        rateSchedule: schedule,
        applyImmediateRate: immediateUpdateInfo.willUpdateNow,
        immediateRate: immediateUpdateInfo.rate,
        immediatePayment: immediateUpdateInfo.payment,
      });
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      onClose();
    } catch (err) {
      Alert.alert('儲存失敗', String(err));
    } finally {
      setSaving(false);
    }
  };

  const visibleRows = showAllRows ? simulation.rows : simulation.rows.slice(0, 36);

  return (
    <Modal
      visible={loan !== null}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        style={styles.root}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        {/* Header */}
        <View style={styles.header}>
          <Pressable onPress={onClose} hitSlop={10}>
            <Text style={styles.cancelText}>關閉</Text>
          </Pressable>
          <Text style={styles.headerTitle} numberOfLines={1}>
            機動利率調整與試算
          </Text>
          <Pressable onPress={handleCommitSave} disabled={saving} hitSlop={10}>
            <Text style={[styles.saveText, saving && { opacity: 0.5 }]}>
              {saving ? '儲存中' : '儲存'}
            </Text>
          </Pressable>
        </View>

        <ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
        >
          {/* Current Loan Snapshot */}
          <View style={styles.snapshotCard}>
            <View style={styles.snapshotTop}>
              <Text style={styles.snapshotName} numberOfLines={1}>
                {loan.name}
              </Text>
              <View style={styles.termBadge}>
                <Text style={styles.termBadgeText}>
                  下期第 {termInfo.nextTerm} / {termInfo.totalMonths} 期
                </Text>
              </View>
            </View>
            <View style={styles.snapshotStatsRow}>
              <View style={styles.snapshotChip}>
                <Text style={styles.snapshotChipLabel}>目前剩餘本金</Text>
                <Text style={styles.snapshotChipVal}>
                  {formatCurrency(loan.remaining_principal)}
                </Text>
              </View>
              <View style={styles.snapshotChip}>
                <Text style={styles.snapshotChipLabel}>目前利率</Text>
                <Text style={styles.snapshotChipVal}>
                  {formatRate(loan.annual_rate)}
                </Text>
              </View>
              <View style={styles.snapshotChip}>
                <Text style={styles.snapshotChipLabel}>目前月繳</Text>
                <Text style={styles.snapshotChipVal}>
                  {formatCurrency(loan.monthly_payment)}
                </Text>
              </View>
            </View>

            {/* Quick Total Term Alignment */}
            <View style={styles.totalTermBox}>
              <View style={styles.totalTermHeader}>
                <Text style={styles.totalTermLabel}>
                  原貸款總期數（用來對齊「第幾期」）：
                </Text>
                <TextInput
                  style={styles.totalTermInput}
                  value={totalMonthsText}
                  onChangeText={(t) => setTotalMonthsText(t.replace(/[^0-9]/g, ''))}
                  keyboardType="number-pad"
                  placeholder={String(loan.remaining_months)}
                  placeholderTextColor="#64748B"
                />
                <Text style={styles.totalTermUnit}>期</Text>
              </View>
              <View style={styles.totalTermChips}>
                {QUICK_TOTAL_TERMS.filter(
                  (opt) => opt.months >= loan.remaining_months
                ).map((opt) => {
                  const active = effectiveTotalMonths === opt.months;
                  return (
                    <Pressable
                      key={opt.label}
                      style={[
                        styles.darkChip,
                        active && styles.darkChipActive,
                      ]}
                      onPress={() => {
                        Haptics.selectionAsync();
                        setTotalMonthsText(String(opt.months));
                      }}
                    >
                      <Text
                        style={[
                          styles.darkChipText,
                          active && styles.darkChipTextActive,
                        ]}
                      >
                        {opt.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          </View>

          {/* Add Rate Change Form */}
          <View style={styles.card}>
            <View style={styles.cardTitleRow}>
              <Ionicons name="trending-up" size={18} color={Colors.primary} />
              <Text style={styles.cardTitle}>新增利率調整點（可設定多次）</Text>
            </View>
            <Text style={styles.cardHint}>
              銀行升降息或階段利率轉換時，設定「自第幾期起」與「新利率」，系統會自動重算之後每一期的本金與利息。
            </Text>

            {/* Start Term Input + Quick Offsets */}
            <View style={styles.fieldRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.fieldLabel}>自第幾期開始套用</Text>
                <TextInput
                  style={styles.input}
                  value={startTermText}
                  onChangeText={(t) => setStartTermText(t.replace(/[^0-9]/g, ''))}
                  keyboardType="number-pad"
                  placeholder={`例：${termInfo.nextTerm}`}
                  placeholderTextColor={Colors.inkMuted}
                />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.fieldLabel}>調整後年利率 (%)</Text>
                <TextInput
                  style={styles.input}
                  value={newRateText}
                  onChangeText={(t) => setNewRateText(t.replace(/[^0-9.]/g, ''))}
                  keyboardType="decimal-pad"
                  placeholder="例：2.305"
                  placeholderTextColor={Colors.inkMuted}
                />
              </View>
            </View>

            {/* Quick Start Term Chips */}
            <View style={styles.chipRow}>
              {[
                { label: `下期(第${termInfo.nextTerm}期)`, term: termInfo.nextTerm },
                { label: '+6期', term: Math.min(effectiveTotalMonths, termInfo.nextTerm + 6) },
                { label: '+1年(12期)', term: Math.min(effectiveTotalMonths, termInfo.nextTerm + 12) },
                { label: '+2年(24期)', term: Math.min(effectiveTotalMonths, termInfo.nextTerm + 24) },
                { label: '+3年(36期)', term: Math.min(effectiveTotalMonths, termInfo.nextTerm + 36) },
              ].map((opt) => {
                const active = Number(startTermText) === opt.term;
                return (
                  <Pressable
                    key={opt.label}
                    style={[styles.chip, active && styles.chipActive]}
                    onPress={() => {
                      Haptics.selectionAsync();
                      setStartTermText(String(opt.term));
                    }}
                  >
                    <Text
                      style={[styles.chipText, active && styles.chipTextActive]}
                    >
                      {opt.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            {/* Taiwan Central Bank +/- Half-code / Full-code Chips */}
            <Text style={styles.subLabel}>
              央行升降息快捷加減（以目前輸入或前段利率 {formatRate(referenceRateBeforeInputTerm)} 為基準）：
            </Text>
            <View style={styles.chipRow}>
              {RATE_DELTA_CHIPS.map((c) => (
                <Pressable
                  key={c.label}
                  style={[
                    styles.deltaChip,
                    c.up ? styles.deltaChipUp : styles.deltaChipDown,
                  ]}
                  onPress={() => handleApplyDeltaChip(c.delta, c.label)}
                >
                  <Text
                    style={[
                      styles.deltaChipText,
                      c.up ? styles.deltaChipTextUp : styles.deltaChipTextDown,
                    ]}
                  >
                    {c.label}
                  </Text>
                </Pressable>
              ))}
            </View>

            {/* Optional Note + Add Button */}
            <Text style={styles.fieldLabel}>調息原因／備註（選填）</Text>
            <TextInput
              style={styles.input}
              value={rateNote}
              onChangeText={setRateNote}
              placeholder="例：央行升息半碼、新青安補貼結束、第二段機動利率"
              placeholderTextColor={Colors.inkMuted}
            />

            <Pressable
              style={({ pressed }) => [
                styles.addRuleBtn,
                pressed && { opacity: 0.85 },
              ]}
              onPress={handleAddRule}
            >
              <Ionicons name="add-circle-outline" size={18} color="#FFFFFF" />
              <Text style={styles.addRuleBtnText}>加入此段調息排程</Text>
            </Pressable>
          </View>

          {/* Configured Schedule List */}
          <View style={styles.card}>
            <View style={styles.cardTitleRow}>
              <Ionicons name="list-outline" size={18} color={Colors.ink} />
              <Text style={styles.cardTitle}>
                已設定的利率調整清單（{schedule.length} 次）
              </Text>
            </View>
            {schedule.length === 0 ? (
              <Text style={styles.emptyListText}>
                尚未設定任何調息點，目前皆維持 {formatRate(loan.annual_rate)} 攤還。可從上方新增第 1 次升息或降息！
              </Text>
            ) : (
              schedule.map((rule, idx) => {
                const prevRate =
                  idx === 0 ? loan.annual_rate : schedule[idx - 1].annual_rate;
                const diff = Math.round((rule.annual_rate - prevRate) * 1000) / 1000;
                const isImmediate = rule.start_term <= termInfo.nextTerm;
                return (
                  <Pressable
                    key={rule.id}
                    style={styles.ruleRow}
                    onPress={() => handleEditRule(rule)}
                  >
                    <View style={styles.ruleLeft}>
                      <View style={styles.ruleTopLine}>
                        <View
                          style={[
                            styles.ruleStatusPill,
                            isImmediate
                              ? styles.ruleStatusNow
                              : styles.ruleStatusFuture,
                          ]}
                        >
                          <Text
                            style={[
                              styles.ruleStatusText,
                              isImmediate
                                ? styles.ruleStatusTextNow
                                : styles.ruleStatusTextFuture,
                            ]}
                          >
                            {isImmediate ? '本期即生效' : '預約生效'}
                          </Text>
                        </View>
                        <Text style={styles.ruleTermText}>
                          第 {rule.start_term} 期起
                        </Text>
                        <Ionicons
                          name="arrow-forward"
                          size={13}
                          color={Colors.inkMuted}
                        />
                        <Text style={styles.ruleRateText}>
                          {formatRate(rule.annual_rate)}
                        </Text>
                        {diff !== 0 ? (
                          <Text
                            style={[
                              styles.ruleDiffText,
                              diff > 0 ? styles.diffUp : styles.diffDown,
                            ]}
                          >
                            {diff > 0 ? `▲+${diff}%` : `▼${diff}%`}
                          </Text>
                        ) : null}
                      </View>
                      {rule.note ? (
                        <Text style={styles.ruleNoteText}>{rule.note}</Text>
                      ) : null}
                    </View>
                    <Pressable
                      onPress={() => handleDeleteRule(rule.id)}
                      hitSlop={10}
                      style={styles.deleteIconBtn}
                    >
                      <Ionicons
                        name="trash-outline"
                        size={17}
                        color={Colors.inkMuted}
                      />
                    </Pressable>
                  </Pressable>
                );
              })
            )}
          </View>

          {/* Recalculated Stages & Total Interest Comparison */}
          <View style={styles.card}>
            <View style={styles.cardTitleRow}>
              <Ionicons name="calculator-outline" size={18} color={Colors.primary} />
              <Text style={styles.cardTitle}>自動重算：各階段月繳與利息影響</Text>
            </View>

            <View style={styles.impactRow}>
              <View style={styles.impactBox}>
                <Text style={styles.impactLabel}>排程剩餘總利息</Text>
                <Text style={styles.impactValue}>
                  {formatCurrency(simulation.totalInterest)}
                </Text>
              </View>
              <View
                style={[
                  styles.impactBox,
                  simulation.interestDelta > 0
                    ? styles.impactBoxUp
                    : simulation.interestDelta < 0
                      ? styles.impactBoxDown
                      : null,
                ]}
              >
                <Text style={styles.impactLabel}>
                  較原利率 ({formatRate(loan.annual_rate)})
                </Text>
                <Text
                  style={[
                    styles.impactValue,
                    simulation.interestDelta > 0
                      ? styles.diffUp
                      : simulation.interestDelta < 0
                        ? styles.diffDown
                        : null,
                  ]}
                >
                  {simulation.interestDelta > 0
                    ? `+${formatCurrency(simulation.interestDelta)} 利息`
                    : simulation.interestDelta < 0
                      ? `省 ${formatCurrency(Math.abs(simulation.interestDelta))}`
                      : '持平（無變動）'}
                </Text>
              </View>
            </View>

            {/* Stage Cards */}
            {simulation.stages.map((st, idx) => (
              <View key={`${st.startTerm}_${idx}`} style={styles.stageRow}>
                <View style={styles.stageLeft}>
                  <View style={styles.stageHeaderLine}>
                    <Text style={styles.stageTermRange}>
                      第 {st.startTerm}
                      {st.endTerm > st.startTerm ? ` ～ ${st.endTerm}` : ''} 期
                    </Text>
                    <View style={styles.stageRatePill}>
                      <Text style={styles.stageRateText}>
                        {formatRate(st.annualRate)}
                      </Text>
                    </View>
                    {st.isGraceStage ? (
                      <View style={styles.stageGracePill}>
                        <Text style={styles.stageGraceText}>寬限期</Text>
                      </View>
                    ) : null}
                  </View>
                  <Text style={styles.stageSub}>
                    本階段還本 {formatCurrency(st.totalPrincipalInStage)} · 利息{' '}
                    {formatCurrency(st.totalInterestInStage)}
                    {st.note ? ` · ${st.note}` : ''}
                  </Text>
                </View>
                <View style={styles.stageRight}>
                  <Text style={styles.stagePayment}>
                    {formatCurrency(st.monthlyPayment)}
                    <Text style={styles.stageUnit}>/月</Text>
                  </Text>
                  {st.paymentDiffFromPrev !== null &&
                  st.paymentDiffFromPrev !== 0 ? (
                    <Text
                      style={[
                        styles.stageDiff,
                        st.paymentDiffFromPrev > 0
                          ? styles.diffUp
                          : styles.diffDown,
                      ]}
                    >
                      {st.paymentDiffFromPrev > 0
                        ? `+${formatCurrency(st.paymentDiffFromPrev)}/月`
                        : `${formatCurrency(st.paymentDiffFromPrev)}/月`}
                    </Text>
                  ) : null}
                </View>
              </View>
            ))}

            {/* Expandable Per-Period Amortization Table */}
            <Pressable
              style={styles.expandTableBtn}
              onPress={() => {
                Haptics.selectionAsync();
                setShowTable((v) => !v);
              }}
            >
              <Text style={styles.expandTableText}>
                {showTable
                  ? '收合逐期本金／利息明細表'
                  : `展開逐期本金／利息明細表（共 ${simulation.rows.length} 期）`}
              </Text>
              <Ionicons
                name={showTable ? 'chevron-up' : 'chevron-down'}
                size={16}
                color={Colors.primary}
              />
            </Pressable>

            {showTable ? (
              <View style={styles.tableWrap}>
                <View style={styles.tableHeader}>
                  <Text style={[styles.th, { width: 42 }]}>期數</Text>
                  <Text style={[styles.th, { width: 48 }]}>利率</Text>
                  <Text style={[styles.th, { flex: 1, textAlign: 'right' }]}>
                    月繳
                  </Text>
                  <Text style={[styles.th, { flex: 1, textAlign: 'right' }]}>
                    還本
                  </Text>
                  <Text style={[styles.th, { flex: 1, textAlign: 'right' }]}>
                    利息
                  </Text>
                </View>
                {visibleRows.map((r) => (
                  <View
                    key={r.term}
                    style={[
                      styles.tableRow,
                      r.rateChanged && styles.tableRowHighlight,
                    ]}
                  >
                    {r.rateChanged ? (
                      <View style={styles.tableChangeTagRow}>
                        <Text style={styles.tableChangeTag}>
                          ⚡ 第 {r.term} 期調息 → {formatRate(r.annualRate)}
                          {r.rateNote ? `（${r.rateNote}）` : ''}
                        </Text>
                      </View>
                    ) : null}
                    <View style={styles.tableRowCols}>
                      <Text style={[styles.td, { width: 42, fontWeight: '700' }]}>
                        #{r.term}
                      </Text>
                      <Text style={[styles.td, { width: 48, color: Colors.inkSecondary }]}>
                        {formatRate(r.annualRate)}
                      </Text>
                      <Text style={[styles.tdNum, { flex: 1 }]}>
                        {r.payment.toLocaleString()}
                      </Text>
                      <Text
                        style={[
                          styles.tdNum,
                          { flex: 1, color: Colors.primaryDark },
                        ]}
                      >
                        {r.principalPart.toLocaleString()}
                      </Text>
                      <Text
                        style={[styles.tdNum, { flex: 1, color: Colors.warning }]}
                      >
                        {r.interestPart.toLocaleString()}
                      </Text>
                    </View>
                  </View>
                ))}
                {!showAllRows && simulation.rows.length > 36 ? (
                  <Pressable
                    style={styles.showMoreBtn}
                    onPress={() => setShowAllRows(true)}
                  >
                    <Text style={styles.showMoreText}>
                      顯示剩餘全部 {simulation.rows.length} 期明細
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            ) : null}
          </View>
        </ScrollView>

        {/* Sticky Save Bar */}
        <View style={styles.footer}>
          {immediateUpdateInfo.willUpdateNow ? (
            <Text style={styles.immediateHint}>
              ⚡ 含本期生效調息：儲存將同步更新目前利率為{' '}
              {formatRate(immediateUpdateInfo.rate)}、月繳{' '}
              {formatCurrency(immediateUpdateInfo.payment)}
            </Text>
          ) : (
            <Text style={styles.footerHint}>
              未來預約調息會在「計入還款」走到該期數時自動切換利率並重算月繳！
            </Text>
          )}
          <Pressable
            style={({ pressed }) => [
              styles.footerBtn,
              pressed && { opacity: 0.88 },
              saving && { opacity: 0.6 },
            ]}
            onPress={handleCommitSave}
            disabled={saving}
          >
            <Ionicons name="checkmark-circle" size={18} color="#FFFFFF" />
            <Text style={styles.footerBtnText}>
              {immediateUpdateInfo.willUpdateNow
                ? `儲存並套用新利率 (${formatRate(immediateUpdateInfo.rate)})`
                : '儲存多段調息排程'}
            </Text>
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: Colors.background,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingVertical: 15,
    backgroundColor: Colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: Colors.border,
  },
  headerTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: Colors.ink,
    flex: 1,
    textAlign: 'center',
    marginHorizontal: 10,
  },
  cancelText: {
    fontSize: 15,
    color: Colors.inkSecondary,
  },
  saveText: {
    fontSize: 15,
    fontWeight: '700',
    color: Colors.primary,
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    padding: 16,
    paddingBottom: 32,
  },
  snapshotCard: {
    backgroundColor: Colors.cardDark,
    borderRadius: 18,
    padding: 16,
    marginBottom: 14,
    ...Shadows.floating,
  },
  snapshotTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 12,
  },
  snapshotName: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '800',
    flex: 1,
  },
  termBadge: {
    backgroundColor: 'rgba(94, 234, 212, 0.16)',
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  termBadgeText: {
    color: '#5EEAD4',
    fontSize: 12,
    fontWeight: '700',
  },
  snapshotStatsRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 12,
  },
  snapshotChip: {
    flex: 1,
    backgroundColor: Colors.cardDarkSecondary,
    borderRadius: 11,
    padding: 9,
  },
  snapshotChipLabel: {
    color: '#94A3B8',
    fontSize: 11,
    marginBottom: 2,
  },
  snapshotChipVal: {
    color: '#F8FAFC',
    fontSize: 13,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  totalTermBox: {
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderRadius: 12,
    padding: 10,
  },
  totalTermHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 8,
  },
  totalTermLabel: {
    color: '#CBD5E1',
    fontSize: 12,
    flex: 1,
  },
  totalTermInput: {
    width: 62,
    backgroundColor: '#0F172A',
    borderWidth: 1,
    borderColor: '#334155',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 4,
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
    textAlign: 'center',
  },
  totalTermUnit: {
    color: '#94A3B8',
    fontSize: 12,
  },
  totalTermChips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  darkChip: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
  darkChipActive: {
    backgroundColor: '#5EEAD4',
  },
  darkChipText: {
    color: '#CBD5E1',
    fontSize: 11,
    fontWeight: '600',
  },
  darkChipTextActive: {
    color: '#0F172A',
    fontWeight: '700',
  },
  card: {
    backgroundColor: Colors.surface,
    borderRadius: 16,
    padding: 15,
    marginBottom: 14,
    ...Shadows.card,
  },
  cardTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 6,
  },
  cardTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: Colors.ink,
  },
  cardHint: {
    fontSize: 12,
    color: Colors.inkSecondary,
    lineHeight: 18,
    marginBottom: 12,
  },
  fieldRow: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 10,
  },
  fieldLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: Colors.inkSecondary,
    marginBottom: 5,
  },
  subLabel: {
    fontSize: 11,
    color: Colors.inkMuted,
    marginBottom: 6,
    marginTop: 2,
  },
  input: {
    backgroundColor: Colors.surfaceMuted,
    borderRadius: 11,
    borderWidth: 1,
    borderColor: Colors.border,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    color: Colors.ink,
    fontVariant: ['tabular-nums'],
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 12,
  },
  chip: {
    backgroundColor: Colors.surfaceMuted,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 6,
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
  },
  deltaChip: {
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderWidth: 1,
  },
  deltaChipUp: {
    backgroundColor: '#FEF3C7',
    borderColor: '#FCD34D',
  },
  deltaChipDown: {
    backgroundColor: '#DCFCE7',
    borderColor: '#86EFAC',
  },
  deltaChipText: {
    fontSize: 12,
    fontWeight: '700',
  },
  deltaChipTextUp: {
    color: '#B45309',
  },
  deltaChipTextDown: {
    color: '#15803D',
  },
  addRuleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    marginTop: 12,
    backgroundColor: Colors.primary,
    paddingVertical: 11,
    borderRadius: 12,
  },
  addRuleBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
  emptyListText: {
    fontSize: 13,
    color: Colors.inkMuted,
    lineHeight: 20,
    marginTop: 4,
  },
  ruleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: Colors.border,
  },
  ruleLeft: {
    flex: 1,
  },
  ruleTopLine: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  ruleStatusPill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
  ruleStatusNow: {
    backgroundColor: '#FEF3C7',
  },
  ruleStatusFuture: {
    backgroundColor: '#E0F2FE',
  },
  ruleStatusText: {
    fontSize: 11,
    fontWeight: '700',
  },
  ruleStatusTextNow: {
    color: '#B45309',
  },
  ruleStatusTextFuture: {
    color: '#0369A1',
  },
  ruleTermText: {
    fontSize: 14,
    fontWeight: '700',
    color: Colors.ink,
  },
  ruleRateText: {
    fontSize: 14,
    fontWeight: '800',
    color: Colors.primaryDark,
    fontVariant: ['tabular-nums'],
  },
  ruleDiffText: {
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  ruleNoteText: {
    fontSize: 12,
    color: Colors.inkSecondary,
    marginTop: 3,
  },
  deleteIconBtn: {
    padding: 6,
  },
  diffUp: {
    color: '#DC2626',
  },
  diffDown: {
    color: '#15803D',
  },
  impactRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 6,
    marginBottom: 12,
  },
  impactBox: {
    flex: 1,
    backgroundColor: Colors.surfaceMuted,
    borderRadius: 12,
    padding: 11,
  },
  impactBoxUp: {
    backgroundColor: '#FEF2F2',
  },
  impactBoxDown: {
    backgroundColor: '#F0FDF4',
  },
  impactLabel: {
    fontSize: 11,
    color: Colors.inkSecondary,
    marginBottom: 3,
  },
  impactValue: {
    fontSize: 15,
    fontWeight: '800',
    color: Colors.ink,
    fontVariant: ['tabular-nums'],
  },
  stageRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: Colors.border,
    gap: 8,
  },
  stageLeft: {
    flex: 1,
  },
  stageHeaderLine: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 3,
  },
  stageTermRange: {
    fontSize: 13,
    fontWeight: '700',
    color: Colors.ink,
  },
  stageRatePill: {
    backgroundColor: Colors.primaryLight,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
  stageRateText: {
    fontSize: 11,
    fontWeight: '700',
    color: Colors.primaryDark,
  },
  stageGracePill: {
    backgroundColor: '#FEF3C7',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  stageGraceText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#B45309',
  },
  stageSub: {
    fontSize: 11,
    color: Colors.inkMuted,
  },
  stageRight: {
    alignItems: 'flex-end',
  },
  stagePayment: {
    fontSize: 15,
    fontWeight: '800',
    color: Colors.ink,
    fontVariant: ['tabular-nums'],
  },
  stageUnit: {
    fontSize: 11,
    fontWeight: '500',
    color: Colors.inkMuted,
  },
  stageDiff: {
    fontSize: 11,
    fontWeight: '700',
    marginTop: 2,
    fontVariant: ['tabular-nums'],
  },
  expandTableBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    marginTop: 12,
    paddingVertical: 9,
    borderRadius: 10,
    backgroundColor: Colors.primaryLight,
  },
  expandTableText: {
    fontSize: 13,
    fontWeight: '700',
    color: Colors.primaryDark,
  },
  tableWrap: {
    marginTop: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: Colors.border,
    overflow: 'hidden',
  },
  tableHeader: {
    flexDirection: 'row',
    backgroundColor: Colors.surfaceMuted,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  th: {
    fontSize: 11,
    fontWeight: '700',
    color: Colors.inkSecondary,
  },
  tableRow: {
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderTopWidth: 1,
    borderTopColor: Colors.border,
  },
  tableRowHighlight: {
    backgroundColor: '#FFFBEB',
  },
  tableChangeTagRow: {
    marginBottom: 4,
  },
  tableChangeTag: {
    fontSize: 11,
    fontWeight: '700',
    color: '#B45309',
  },
  tableRowCols: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  td: {
    fontSize: 12,
    color: Colors.ink,
    fontVariant: ['tabular-nums'],
  },
  tdNum: {
    fontSize: 12,
    fontWeight: '600',
    color: Colors.ink,
    textAlign: 'right',
    fontVariant: ['tabular-nums'],
  },
  showMoreBtn: {
    paddingVertical: 10,
    alignItems: 'center',
    borderTopWidth: 1,
    borderTopColor: Colors.border,
    backgroundColor: Colors.surfaceMuted,
  },
  showMoreText: {
    fontSize: 12,
    fontWeight: '700',
    color: Colors.primaryDark,
  },
  footer: {
    backgroundColor: Colors.surface,
    borderTopWidth: 1,
    borderTopColor: Colors.border,
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: Platform.OS === 'ios' ? 24 : 14,
  },
  immediateHint: {
    fontSize: 12,
    fontWeight: '600',
    color: '#B45309',
    textAlign: 'center',
    marginBottom: 8,
  },
  footerHint: {
    fontSize: 11,
    color: Colors.inkMuted,
    textAlign: 'center',
    marginBottom: 8,
  },
  footerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: Colors.primary,
    paddingVertical: 13,
    borderRadius: 13,
  },
  footerBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
});
