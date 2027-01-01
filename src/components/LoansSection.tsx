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
import { LOAN_TYPES, LOAN_TYPE_MAP } from '../constants/categories';
import {
  addLoan,
  archiveLoanStatus,
  deleteLoan,
  getAllLoans,
  logLoanPayment,
  setLoanNotificationId,
  toggleLoanActive,
  updateLoan,
  updateLoanRateSchedule,
} from '../db/database';
import { Colors, Shadows, formatCurrency } from '../theme';
import { Loan, LoanRateChange, LoanType } from '../types';
import {
  calculateGraceInterestPayment,
  calculateMonthlyAmortization,
  calculatePostGracePayment,
  estimateRemainingMonths,
  getLoanTermInfo,
  normalizeLoanRateSchedule,
  splitLoanPayment,
} from '../utils/finance';
import { LoanRateScheduleModal } from './LoanRateScheduleModal';
import {
  cancelScheduledReminder,
  computeReminderDayOfMonth,
  scheduleLoanBalanceReminder,
  sendTestLoanReminder,
} from '../utils/notifications';

interface LoansSectionProps {
  dataVersion: number;
  onDataChanged: () => void;
}

export const LoansSection: React.FC<LoansSectionProps> = ({
  dataVersion,
  onDataChanged,
}) => {
  const [loans, setLoans] = useState<Loan[]>([]);
  const [modalVisible, setModalVisible] = useState(false);
  const [editingLoan, setEditingLoan] = useState<Loan | null>(null);
  const [lifecycleLoan, setLifecycleLoan] = useState<Loan | null>(null);
  const [rateModalLoan, setRateModalLoan] = useState<Loan | null>(null);
  const [showArchived, setShowArchived] = useState(false);

  // Form fields
  const [name, setName] = useState('');
  const [loanType, setLoanType] = useState<LoanType>('mortgage');
  const [principalTotalText, setPrincipalTotalText] = useState('');
  const [remainingPrincipalText, setRemainingPrincipalText] = useState('');
  const [originalTotalMonthsText, setOriginalTotalMonthsText] = useState('');
  const [annualRateText, setAnnualRateText] = useState('2.18');
  const [remainingMonthsText, setRemainingMonthsText] = useState('360');
  const [graceMonthsText, setGraceMonthsText] = useState('0');
  const [monthlyPaymentText, setMonthlyPaymentText] = useState('');
  const [paymentDayText, setPaymentDayText] = useState('15');
  const [remindEnabled, setRemindEnabled] = useState(true);
  const [remindDaysText, setRemindDaysText] = useState('3');
  const [note, setNote] = useState('');
  const [monthsCalcNote, setMonthsCalcNote] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    const rows = await getAllLoans();
    setLoans(rows);
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData, dataVersion]);

  const { ongoingLoans, archivedLoans } = useMemo(() => {
    const ongoing: Loan[] = [];
    const archived: Loan[] = [];
    for (const l of loans) {
      if (l.status === 'paid_off' || l.status === 'refinanced') {
        archived.push(l);
      } else {
        ongoing.push(l);
      }
    }
    return { ongoingLoans: ongoing, archivedLoans: archived };
  }, [loans]);

  const summary = useMemo(() => {
    const active = ongoingLoans.filter(
      (l) => l.is_active === 1 && l.status === 'active'
    );
    const monthlyTotal = active.reduce((acc, l) => acc + l.monthly_payment, 0);
    // 進行中與暫停中的貸款計入目前負債；已結清與已轉貸不重複計入
    const remainingTotal = ongoingLoans.reduce(
      (acc, l) => acc + l.remaining_principal,
      0
    );
    const weightedRateNumerator = ongoingLoans.reduce(
      (acc, l) => acc + l.remaining_principal * l.annual_rate,
      0
    );
    const avgRate =
      remainingTotal > 0 ? weightedRateNumerator / remainingTotal : 0;
    return {
      activeCount: active.length,
      monthlyTotal,
      remainingTotal,
      avgRate,
    };
  }, [ongoingLoans]);

  const openAddModal = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setEditingLoan(null);
    setName('');
    setLoanType('mortgage');
    setPrincipalTotalText('');
    setRemainingPrincipalText('');
    setOriginalTotalMonthsText('');
    setAnnualRateText('2.18');
    setRemainingMonthsText('360');
    setGraceMonthsText('0');
    setMonthlyPaymentText('');
    setPaymentDayText('15');
    setRemindEnabled(true);
    setRemindDaysText('3');
    setNote('');
    setMonthsCalcNote(null);
    setModalVisible(true);
  };

  const openEditModal = (loan: Loan) => {
    Haptics.selectionAsync();
    setEditingLoan(loan);
    setName(loan.name);
    setLoanType(loan.loan_type);
    setPrincipalTotalText(String(Math.round(loan.principal_total)));
    setRemainingPrincipalText(String(Math.round(loan.remaining_principal)));
    setOriginalTotalMonthsText(
      loan.total_months && loan.total_months > 0
        ? String(loan.total_months)
        : String(loan.remaining_months)
    );
    setAnnualRateText(String(loan.annual_rate));
    setRemainingMonthsText(String(loan.remaining_months));
    setGraceMonthsText(String(loan.grace_months_remaining ?? 0));
    setMonthlyPaymentText(String(Math.round(loan.monthly_payment)));
    setPaymentDayText(String(loan.payment_day));
    setRemindEnabled(loan.remind_enabled === 1);
    setRemindDaysText(String(loan.remind_days_before ?? 3));
    setNote(loan.note);
    setMonthsCalcNote(null);
    setModalVisible(true);
  };

  const liveGracePreview = useMemo(() => {
    const principal =
      Number(remainingPrincipalText) || Number(principalTotalText) || 0;
    const rate = Number(annualRateText) || 0;
    const months = Number(remainingMonthsText) || 0;
    const grace = Math.max(0, Math.round(Number(graceMonthsText) || 0));
    if (principal <= 0 || months <= 0) return null;
    return {
      gracePayment: calculateGraceInterestPayment(principal, rate),
      postGracePayment: calculatePostGracePayment(principal, rate, months, grace),
      graceMonths: grace,
    };
  }, [
    remainingPrincipalText,
    principalTotalText,
    annualRateText,
    remainingMonthsText,
    graceMonthsText,
  ]);

  const handleAutoCalcPayment = () => {
    const principal =
      Number(remainingPrincipalText) || Number(principalTotalText) || 0;
    const rate = Number(annualRateText) || 0;
    const months = Number(remainingMonthsText) || 0;
    const grace = Math.max(0, Math.round(Number(graceMonthsText) || 0));
    if (principal <= 0 || months <= 0) {
      Alert.alert(
        '請先填寫本金與期數',
        '填好「剩餘本金（或總額）」與「剩餘期數」就能自動試算月繳！'
      );
      return;
    }
    const calc =
      grace > 0
        ? calculateGraceInterestPayment(principal, rate)
        : calculateMonthlyAmortization(principal, rate, months);
    Haptics.selectionAsync();
    setMonthlyPaymentText(String(calc));
  };

  /**
   * 依「原貸款總期數（年限）＋ 貸款總額 ＋ 年利率」一次算出正確月繳，
   * 若已還部分本金（目前剩餘本金 < 貸款總額），自動再反推精確「剩餘期數」！
   */
  const calcFromOriginalTotalMonths = (
    totalMonthsVal: number,
    silentIfIncomplete = false
  ) => {
    const total =
      Number(principalTotalText) || Number(remainingPrincipalText) || 0;
    const remaining =
      Number(remainingPrincipalText) || Number(principalTotalText) || 0;
    const rate = Number(annualRateText) || 0;
    const grace = Math.max(0, Math.round(Number(graceMonthsText) || 0));

    if (totalMonthsVal <= 0) {
      if (!silentIfIncomplete) {
        Alert.alert('請先選擇或輸入原貸款總期數', '例如 10 年期信貸為 120 期、30 年房貸為 360 期。');
      }
      return;
    }

    if (total <= 0) {
      // 尚未填總額時，先把剩餘期數設為總期數方便新貸款使用
      setRemainingMonthsText(String(totalMonthsVal));
      setMonthsCalcNote(null);
      return;
    }

    // 若仍在寬限期，先以寬限期利息為月繳；否則以原貸款總額 + 原總期數算標準本息月繳
    const standardMonthly = calculateMonthlyAmortization(
      total,
      rate,
      Math.max(1, totalMonthsVal - grace)
    );
    const displayPayment =
      grace > 0
        ? calculateGraceInterestPayment(remaining, rate)
        : standardMonthly;

    setMonthlyPaymentText(String(displayPayment));

    let nextRemainingMonths = totalMonthsVal;
    let paidMonths = 0;

    if (grace === 0 && remaining > 0 && remaining < total && standardMonthly > 0) {
      const estRem = estimateRemainingMonths(remaining, rate, standardMonthly, 0);
      if (estRem !== null && estRem <= totalMonthsVal) {
        nextRemainingMonths = estRem;
        paidMonths = Math.max(0, totalMonthsVal - estRem);
      }
    }

    setRemainingMonthsText(String(nextRemainingMonths));

    const remYrs = Math.floor(nextRemainingMonths / 12);
    const remMos = nextRemainingMonths % 12;
    const remDur =
      remYrs > 0
        ? remMos > 0
          ? `${remYrs} 年 ${remMos} 個月`
          : `${remYrs} 年`
        : `${remMos} 個月`;

    const origYrs = totalMonthsVal % 12 === 0 ? `${totalMonthsVal / 12} 年 (${totalMonthsVal} 期)` : `${totalMonthsVal} 期`;
    const paidPart = paidMonths > 0 ? ` · 已還約 ${paidMonths} 期` : '';
    setMonthsCalcNote(
      `✓ 原 ${origYrs}：月繳約 ${formatCurrency(displayPayment)}${paidPart} · 剩餘 ${nextRemainingMonths} 期（${remDur}）`
    );
  };

  const handleAutoCalcMonths = () => {
    const remaining =
      Number(remainingPrincipalText) || Number(principalTotalText) || 0;
    const total = Number(principalTotalText) || 0;
    const rate = Number(annualRateText) || 0;
    const payment = Number(monthlyPaymentText) || 0;
    const grace = Math.max(0, Math.round(Number(graceMonthsText) || 0));

    if (remaining <= 0 || payment <= 0) {
      Alert.alert(
        '請先填寫本金與月繳金額',
        '填好「目前剩餘本金」、「年利率」與「每月還款金額」，即可由月繳反推剩餘期數！'
      );
      return;
    }

    const estMonths = estimateRemainingMonths(remaining, rate, payment, grace);
    if (estMonths === null) {
      const minInterest = Math.round(remaining * (rate / 100 / 12));
      Alert.alert(
        '無法推算還清期數',
        `目前填寫的每月還款金額（${formatCurrency(payment)}）小於或等於單月利息（約 ${formatCurrency(minInterest)}），無法攤還本金；請確認利率與月繳金額是否正確。`
      );
      return;
    }

    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    setRemainingMonthsText(String(estMonths));

    const yrs = Math.floor(estMonths / 12);
    const mos = estMonths % 12;
    const durLabel =
      yrs > 0 ? (mos > 0 ? `${yrs} 年 ${mos} 個月` : `${yrs} 年`) : `${mos} 個月`;

    let extra = '';
    if (total > remaining) {
      const estTotal = estimateRemainingMonths(total, rate, payment, 0);
      if (estTotal && estTotal > estMonths) {
        const paid = estTotal - estMonths;
        extra = ` · 推估原總期數約 ${estTotal} 期（已還約 ${paid} 期）`;
      }
    }
    setMonthsCalcNote(`✓ 已反推剩餘 ${estMonths} 期（約 ${durLabel}）${extra}`);
  };

  const handleSave = async () => {
    if (!name.trim()) {
      Alert.alert('請輸入貸款名稱', '例：國泰房貸、LINE Bank 信貸、車貸');
      return;
    }
    const total = Number(principalTotalText) || Number(remainingPrincipalText) || 0;
    const remaining =
      Number(remainingPrincipalText) || Number(principalTotalText) || 0;
    const rate = Number(annualRateText) || 0;
    const months = Math.max(1, Math.round(Number(remainingMonthsText) || 12));
    const graceMonths = Math.min(
      Math.max(0, months - 1),
      Math.max(0, Math.round(Number(graceMonthsText) || 0))
    );
    const payment =
      Number(monthlyPaymentText) ||
      (graceMonths > 0
        ? calculateGraceInterestPayment(remaining, rate)
        : calculateMonthlyAmortization(remaining, rate, months));
    const day = Math.min(31, Math.max(1, Math.round(Number(paymentDayText) || 15)));
    const remindDays = Math.min(15, Math.max(0, Math.round(Number(remindDaysText) || 0)));

    if (remaining <= 0 || payment <= 0) {
      Alert.alert('請確認金額', '本金與每月應繳金額需大於 0');
      return;
    }

    try {
      let notificationId: string | null = null;
      let permissionDenied = false;

      if (remindEnabled) {
        const res = await scheduleLoanBalanceReminder({
          loanName: name.trim(),
          monthlyPayment: payment,
          paymentDay: day,
          remindDaysBefore: remindDays,
          previousNotificationId: editingLoan?.notification_id,
        });
        notificationId = res.notificationId;
        permissionDenied = res.permissionDenied;
      } else if (editingLoan?.notification_id) {
        await cancelScheduledReminder(editingLoan.notification_id);
      }

      const computedTotalMonths = Math.max(
        Math.round(Number(originalTotalMonthsText) || 0),
        editingLoan?.total_months ?? 0,
        months
      );

      if (editingLoan) {
        await updateLoan(editingLoan.id, {
          name,
          loan_type: loanType,
          principal_total: Math.max(total, remaining),
          remaining_principal: remaining,
          annual_rate: rate,
          monthly_payment: payment,
          total_months: computedTotalMonths,
          remaining_months: months,
          grace_months_remaining: graceMonths,
          payment_day: day,
          remind_days_before: remindDays,
          remind_enabled: remindEnabled,
          notification_id: notificationId,
          note,
        });
      } else {
        await addLoan({
          name,
          loan_type: loanType,
          principal_total: Math.max(total, remaining),
          remaining_principal: remaining,
          annual_rate: rate,
          monthly_payment: payment,
          total_months: computedTotalMonths,
          remaining_months: months,
          grace_months_remaining: graceMonths,
          payment_day: day,
          remind_days_before: remindDays,
          remind_enabled: remindEnabled,
          notification_id: notificationId,
          note,
        });
      }
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setModalVisible(false);
      onDataChanged();

      if (permissionDenied) {
        Alert.alert(
          '已儲存貸款（尚未開啟通知權限）',
          '請到 iPhone「設定 → 通知 → Expo Go」開啟允許通知，即可在扣款前自動提醒確認餘額。'
        );
      }
    } catch (err) {
      Alert.alert('儲存失敗', String(err));
    }
  };

  const handleTestReminder = async (loan: Loan) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    const ok = await sendTestLoanReminder({
      loanName: loan.name,
      monthlyPayment: loan.monthly_payment,
      paymentDay: loan.payment_day,
      remindDaysBefore: loan.remind_days_before ?? 3,
    });
    if (ok) {
      Alert.alert('測試通知已排程', '3 秒後你的 iPhone 頂部會跳出餘額確認提醒！');
    } else {
      Alert.alert(
        '尚未允許通知權限',
        '請先在 iPhone 設定中允許通知權限後再測試。'
      );
    }
  };

  const handleLogPayment = (loan: Loan) => {
    const grace = Math.max(0, loan.grace_months_remaining ?? 0);
    const split = splitLoanPayment(
      loan.remaining_principal,
      loan.annual_rate,
      loan.monthly_payment,
      grace
    );
    const detailMsg =
      grace > 0
        ? `寬限期只還利息 ${formatCurrency(loan.monthly_payment)}，剩餘本金維持 ${formatCurrency(
            split.nextPrincipal
          )}，剩餘寬限期將減為 ${grace - 1} 期。${
            grace === 1
              ? '\n\n⚠️ 此期繳完後寬限期即結束，系統將自動切換下月為本息平均攤還金額！'
              : ''
          }`
        : `將寫入一筆支出 ${formatCurrency(loan.monthly_payment)}（估算還本 ${formatCurrency(
            split.principalPart
          )} ＋ 利息 ${formatCurrency(split.interestPart)}），並自動更新剩餘本金為 ${formatCurrency(
            split.nextPrincipal
          )}。`;

    Alert.alert('計入本月還款？', detailMsg, [
      { text: '取消', style: 'cancel' },
      {
        text: '確定入帳',
        onPress: async () => {
          const res = await logLoanPayment(loan);
          await Haptics.notificationAsync(
            Haptics.NotificationFeedbackType.Success
          );
          if (
            (res.graceEnded || res.rateAdjusted) &&
            loan.remind_enabled === 1 &&
            loan.is_active === 1
          ) {
            const notif = await scheduleLoanBalanceReminder({
              loanName: loan.name,
              monthlyPayment: res.nextMonthlyPayment,
              paymentDay: loan.payment_day,
              remindDaysBefore: loan.remind_days_before,
              previousNotificationId: loan.notification_id,
            });
            await setLoanNotificationId(loan.id, notif.notificationId);
          }
          onDataChanged();
          if (res.rateAdjusted && res.graceEnded) {
            Alert.alert(
              '寬限期結束並套用新利率',
              `「${loan.name}」下期起已自動切換利率為 ${res.nextAnnualRate}% 並進入本息攤還，每月應繳更新為 ${formatCurrency(
                res.nextMonthlyPayment
              )} / 月。`
            );
          } else if (res.rateAdjusted) {
            Alert.alert(
              '機動利率已自動生效',
              `「${loan.name}」下期起已依排程調整利率為 ${res.nextAnnualRate}%，並自動重算每月應繳金額為 ${formatCurrency(
                res.nextMonthlyPayment
              )} / 月。`
            );
          } else if (res.graceEnded) {
            Alert.alert(
              '寬限期已結束',
              `已自動為「${loan.name}」將下個月起應繳金額更新為本息平均攤還 ${formatCurrency(
                res.nextMonthlyPayment
              )} / 月。`
            );
          }
        },
      },
    ]);
  };

  const handleSaveRateSchedule = async (payload: {
    loanId: number;
    totalMonths: number;
    rateSchedule: LoanRateChange[];
    applyImmediateRate: boolean;
    immediateRate: number;
    immediatePayment: number;
  }) => {
    const target = loans.find((l) => l.id === payload.loanId);
    await updateLoanRateSchedule(payload.loanId, {
      total_months: payload.totalMonths,
      rate_schedule: payload.rateSchedule,
      annual_rate: payload.applyImmediateRate
        ? payload.immediateRate
        : undefined,
      monthly_payment: payload.applyImmediateRate
        ? payload.immediatePayment
        : undefined,
    });

    if (
      payload.applyImmediateRate &&
      target &&
      target.remind_enabled === 1 &&
      target.is_active === 1
    ) {
      const notif = await scheduleLoanBalanceReminder({
        loanName: target.name,
        monthlyPayment: payload.immediatePayment,
        paymentDay: target.payment_day,
        remindDaysBefore: target.remind_days_before,
        previousNotificationId: target.notification_id,
      });
      await setLoanNotificationId(target.id, notif.notificationId);
    }

    onDataChanged();
  };

  const handlePayOffLoan = async (loan: Loan) => {
    await cancelScheduledReminder(loan.notification_id);
    await archiveLoanStatus(loan.id, 'paid_off');
    await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    setLifecycleLoan(null);
    onDataChanged();
  };

  const handleRefinanceLoan = async (loan: Loan) => {
    await cancelScheduledReminder(loan.notification_id);
    await archiveLoanStatus(loan.id, 'refinanced');
    await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    setLifecycleLoan(null);
    onDataChanged();

    // 自動把舊貸款的剩餘本金帶入新貸款表單，方便直接填新銀行與新利率
    const carryPrincipal = String(Math.round(loan.remaining_principal));
    setEditingLoan(null);
    setName(`${loan.name}（轉貸新銀行）`);
    setLoanType(loan.loan_type);
    setPrincipalTotalText(carryPrincipal);
    setRemainingPrincipalText(carryPrincipal);
    setAnnualRateText(String(loan.annual_rate));
    setRemainingMonthsText(String(Math.max(12, loan.remaining_months)));
    setGraceMonthsText('0');
    setMonthlyPaymentText('');
    setPaymentDayText(String(loan.payment_day));
    setRemindEnabled(true);
    setRemindDaysText(String(loan.remind_days_before ?? 3));
    setNote(`轉貸自：${loan.name}`);
    setModalVisible(true);
  };

  const handleDelete = (loan: Loan) => {
    Alert.alert('刪除貸款？', `確定要刪除「${loan.name}」嗎？`, [
      { text: '取消', style: 'cancel' },
      {
        text: '刪除',
        style: 'destructive',
        onPress: async () => {
          await cancelScheduledReminder(loan.notification_id);
          await deleteLoan(loan.id);
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
          onDataChanged();
        },
      },
    ]);
  };

  return (
    <View>
      {/* Loan Hero Summary */}
      <View style={styles.heroCard}>
        <View style={styles.heroHeaderRow}>
          <View>
            <Text style={styles.heroLabel}>每月貸款總還款</Text>
            <Text style={styles.heroAmount}>
              {formatCurrency(summary.monthlyTotal)}
              <Text style={styles.heroUnit}> / 月</Text>
            </Text>
          </View>
          <Pressable style={styles.addBtn} onPress={openAddModal}>
            <Ionicons name="add" size={18} color="#0F172A" />
            <Text style={styles.addBtnText}>新增貸款</Text>
          </Pressable>
        </View>

        <View style={styles.heroStatsRow}>
          <View style={styles.heroChip}>
            <Text style={styles.heroChipLabel}>總剩餘本金</Text>
            <Text style={styles.heroChipValue} numberOfLines={1}>
              {formatCurrency(summary.remainingTotal)}
            </Text>
          </View>
          <View style={styles.heroChip}>
            <Text style={styles.heroChipLabel}>加權平均利率</Text>
            <Text style={styles.heroChipValue}>
              {summary.avgRate.toFixed(2)}%
            </Text>
          </View>
        </View>
      </View>

      {/* Loan Cards */}
      {ongoingLoans.length === 0 ? (
        <View style={styles.emptyCard}>
          <Ionicons name="business-outline" size={40} color={Colors.inkMuted} />
          <Text style={styles.emptyTitle}>統一掌握房貸、信貸、車貸</Text>
          <Text style={styles.emptyDesc}>
            記錄貸款總額、目前剩餘本金、利率與寬限期，支援本息攤還試算、一鍵轉貸與扣款前餘額提醒。
          </Text>
          <Pressable style={styles.emptyAddBtn} onPress={openAddModal}>
            <Ionicons name="add-circle-outline" size={18} color="#FFFFFF" />
            <Text style={styles.emptyAddBtnText}>新增第一筆貸款</Text>
          </Pressable>
        </View>
      ) : (
        ongoingLoans.map((loan) => {
          const isActive = loan.is_active === 1;
          const typeInfo = LOAN_TYPE_MAP[loan.loan_type] ?? LOAN_TYPES[4];
          const paidRatio =
            loan.principal_total > 0
              ? Math.min(
                  1,
                  Math.max(
                    0,
                    (loan.principal_total - loan.remaining_principal) /
                      loan.principal_total
                  )
                )
              : 0;
          const graceMonths = Math.max(0, loan.grace_months_remaining ?? 0);
          const { totalMonths, nextTerm } = getLoanTermInfo(loan);
          const rateSchedule = normalizeLoanRateSchedule(loan.rate_schedule);
          const nextUpcomingRateRule = rateSchedule.find(
            (r) => r.start_term > nextTerm
          );
          const split = splitLoanPayment(
            loan.remaining_principal,
            loan.annual_rate,
            loan.monthly_payment,
            graceMonths
          );
          const postGraceEst =
            graceMonths > 0
              ? calculatePostGracePayment(
                  loan.remaining_principal,
                  loan.annual_rate,
                  loan.remaining_months,
                  graceMonths
                )
              : 0;

          return (
            <View
              key={loan.id}
              style={[styles.loanCard, !isActive && styles.loanCardPaused]}
            >
              <View
                style={[styles.accentBar, { backgroundColor: typeInfo.color }]}
              />
              <View style={styles.loanBody}>
                <View style={styles.topRow}>
                  <View style={styles.titleWrap}>
                    <View style={styles.titleLine}>
                      <View
                        style={[
                          styles.typePill,
                          { backgroundColor: `${typeInfo.color}18` },
                        ]}
                      >
                        <Text
                          style={[styles.typePillText, { color: typeInfo.color }]}
                        >
                          {typeInfo.label}
                        </Text>
                      </View>
                      <Text style={styles.loanName} numberOfLines={1}>
                        {loan.name}
                      </Text>
                      {graceMonths > 0 ? (
                        <View style={styles.graceBadge}>
                          <Text style={styles.graceBadgeText}>
                            寬限期剩 {graceMonths} 期
                          </Text>
                        </View>
                      ) : null}
                    </View>
                    <Text style={styles.loanMeta}>
                      每月 {loan.payment_day} 號扣款 · 利率 {loan.annual_rate}% ·{' '}
                      {totalMonths > loan.remaining_months
                        ? `第 ${nextTerm}/${totalMonths} 期（剩 ${loan.remaining_months} 期）`
                        : `剩 ${loan.remaining_months} 期`}
                    </Text>
                    {loan.remind_enabled === 1 && isActive ? (
                      <View style={styles.remindRow}>
                        <Ionicons
                          name="notifications-outline"
                          size={12}
                          color={Colors.primaryDark}
                        />
                        <Text style={styles.remindBadgeText}>
                          每月 {computeReminderDayOfMonth(loan.payment_day, loan.remind_days_before)} 號 09:00 提醒（
                          {loan.remind_days_before === 0
                            ? '扣款當天'
                            : `前 ${loan.remind_days_before} 天`}
                          確認餘額）
                        </Text>
                      </View>
                    ) : null}
                  </View>
                </View>

                <View style={styles.priceRow}>
                  <Text style={styles.monthlyPrice}>
                    {formatCurrency(loan.monthly_payment)}
                    <Text style={styles.priceUnit}>
                      {' '}
                      / 月{graceMonths > 0 ? '（只還息）' : ''}
                    </Text>
                  </Text>
                  {graceMonths > 0 ? (
                    <Text style={styles.splitHint}>
                      寬限期後預估本息攤還：{formatCurrency(postGraceEst)} / 月
                    </Text>
                  ) : (
                    <Text style={styles.splitHint}>
                      本月估本金 {formatCurrency(split.principalPart)} / 息{' '}
                      {formatCurrency(split.interestPart)}
                    </Text>
                  )}
                </View>

                {/* Repayment Progress Bar */}
                <View style={styles.progressSection}>
                  <View style={styles.progressLabelRow}>
                    <Text style={styles.progressText}>
                      剩餘本金 {formatCurrency(loan.remaining_principal)}
                    </Text>
                    <Text style={styles.progressPct}>
                      已還 {Math.round(paidRatio * 100)}%
                    </Text>
                  </View>
                  <View style={styles.progressTrack}>
                    <View
                      style={[
                        styles.progressFill,
                        {
                          width: `${Math.round(paidRatio * 100)}%`,
                          backgroundColor: typeInfo.color,
                        },
                      ]}
                    />
                  </View>
                </View>

                {/* Adjustable Rate Schedule Entry Bar */}
                <Pressable
                  style={({ pressed }) => [
                    styles.rateScheduleBar,
                    rateSchedule.length > 0 && styles.rateScheduleBarActive,
                    pressed && { opacity: 0.78 },
                  ]}
                  onPress={() => {
                    Haptics.selectionAsync();
                    setRateModalLoan(loan);
                  }}
                >
                  <Ionicons
                    name="trending-up-outline"
                    size={14}
                    color={
                      rateSchedule.length > 0 ? '#B45309' : Colors.primaryDark
                    }
                  />
                  <Text
                    style={[
                      styles.rateScheduleBarText,
                      rateSchedule.length > 0 &&
                        styles.rateScheduleBarTextActive,
                    ]}
                    numberOfLines={1}
                  >
                    {nextUpcomingRateRule
                      ? `已排 ${rateSchedule.length} 段調息 · 第 ${nextUpcomingRateRule.start_term} 期起 ${nextUpcomingRateRule.annual_rate}%`
                      : rateSchedule.length > 0
                        ? `已設 ${rateSchedule.length} 段機動利率（點此管理／試算）`
                        : '機動利率（升降息）分期調整與本息試算'}
                  </Text>
                  <Ionicons
                    name="chevron-forward"
                    size={14}
                    color={rateSchedule.length > 0 ? '#B45309' : Colors.inkMuted}
                  />
                </Pressable>

                <View style={styles.actionsRow}>
                  <View style={styles.leftActionGroup}>
                    <Pressable
                      style={({ pressed }) => [
                        styles.payBtn,
                        pressed && { opacity: 0.75 },
                      ]}
                      onPress={() => handleLogPayment(loan)}
                    >
                      <Ionicons
                        name="checkmark-done-outline"
                        size={15}
                        color={Colors.primaryDark}
                      />
                      <Text style={styles.payBtnText}>計入還款</Text>
                    </Pressable>
                    <Pressable
                      style={({ pressed }) => [
                        styles.lifecycleBtn,
                        pressed && { opacity: 0.75 },
                      ]}
                      onPress={() => {
                        Haptics.selectionAsync();
                        setLifecycleLoan(loan);
                      }}
                    >
                      <Ionicons
                        name="swap-horizontal-outline"
                        size={14}
                        color={Colors.inkSecondary}
                      />
                      <Text style={styles.lifecycleBtnText}>結清/轉貸</Text>
                    </Pressable>
                  </View>

                  <View style={styles.rightTools}>
                    <Pressable
                      style={styles.iconBtn}
                      onPress={() => handleTestReminder(loan)}
                      hitSlop={8}
                    >
                      <Ionicons
                        name="notifications-outline"
                        size={18}
                        color={Colors.primary}
                      />
                    </Pressable>
                    <Pressable
                      style={styles.iconBtn}
                      onPress={() => openEditModal(loan)}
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
                      onPress={() => handleDelete(loan)}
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
                        await toggleLoanActive(loan.id, val);
                        if (!val) {
                          await cancelScheduledReminder(loan.notification_id);
                          await setLoanNotificationId(loan.id, null);
                        } else if (loan.remind_enabled === 1) {
                          const res = await scheduleLoanBalanceReminder({
                            loanName: loan.name,
                            monthlyPayment: loan.monthly_payment,
                            paymentDay: loan.payment_day,
                            remindDaysBefore: loan.remind_days_before,
                          });
                          await setLoanNotificationId(loan.id, res.notificationId);
                        }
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

      {/* Archived Loans (Paid Off / Refinanced) */}
      {archivedLoans.length > 0 ? (
        <View style={styles.archiveSection}>
          <Pressable
            style={styles.archiveHeader}
            onPress={() => {
              Haptics.selectionAsync();
              setShowArchived((v) => !v);
            }}
          >
            <Text style={styles.archiveHeaderText}>
              歷史貸款紀錄（已結清 / 已轉貸 {archivedLoans.length} 筆）
            </Text>
            <Ionicons
              name={showArchived ? 'chevron-up' : 'chevron-down'}
              size={16}
              color={Colors.inkMuted}
            />
          </Pressable>

          {showArchived
            ? archivedLoans.map((loan) => {
                const isRefinanced = loan.status === 'refinanced';
                return (
                  <View key={loan.id} style={styles.archivedCard}>
                    <View style={{ flex: 1 }}>
                      <View style={styles.titleLine}>
                        <View
                          style={[
                            styles.archiveStatusPill,
                            {
                              backgroundColor: isRefinanced
                                ? Colors.warningLight
                                : Colors.successLight,
                            },
                          ]}
                        >
                          <Text
                            style={[
                              styles.archiveStatusText,
                              {
                                color: isRefinanced
                                  ? Colors.warning
                                  : Colors.success,
                              },
                            ]}
                          >
                            {isRefinanced ? '已轉貸' : '已結清'}
                          </Text>
                        </View>
                        <Text style={styles.archivedName} numberOfLines={1}>
                          {loan.name}
                        </Text>
                      </View>
                      <Text style={styles.archivedMeta}>
                        原貸款 {formatCurrency(loan.principal_total)} · 利率{' '}
                        {loan.annual_rate}%
                        {loan.ended_at ? ` · 結束於 ${loan.ended_at}` : ''}
                      </Text>
                    </View>
                    <Pressable
                      style={styles.iconBtn}
                      onPress={() => handleDelete(loan)}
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

      {/* Adjustable Rate Schedule & Multi-stage Amortization Modal */}
      <LoanRateScheduleModal
        loan={rateModalLoan}
        onClose={() => setRateModalLoan(null)}
        onSave={handleSaveRateSchedule}
      />

      {/* Lifecycle Action Modal: Refinance or Pay Off */}
      <Modal
        visible={lifecycleLoan !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setLifecycleLoan(null)}
      >
        <View style={styles.lifecycleBackdrop}>
          <View style={styles.lifecycleCard}>
            <Text style={styles.lifecycleTitle}>
              處理「{lifecycleLoan?.name}」
            </Text>
            <Text style={styles.lifecycleSub}>
              目前剩餘本金：
              {formatCurrency(lifecycleLoan?.remaining_principal ?? 0)}
              （不會刪除過去已記錄的還款明細）
            </Text>

            <Pressable
              style={styles.lifecycleOptionPrimary}
              onPress={() =>
                lifecycleLoan && handleRefinanceLoan(lifecycleLoan)
              }
            >
              <Ionicons name="swap-horizontal" size={20} color="#FFFFFF" />
              <View style={{ flex: 1 }}>
                <Text style={styles.lifecycleOptionTitleLight}>
                  一鍵轉貸到新銀行
                </Text>
                <Text style={styles.lifecycleOptionDescLight}>
                  自動封存舊貸款（不重複算負債），並將剩餘本金帶入新貸款表單
                </Text>
              </View>
            </Pressable>

            <Pressable
              style={styles.lifecycleOptionSecondary}
              onPress={() => lifecycleLoan && handlePayOffLoan(lifecycleLoan)}
            >
              <Ionicons
                name="checkmark-circle-outline"
                size={20}
                color={Colors.success}
              />
              <View style={{ flex: 1 }}>
                <Text style={styles.lifecycleOptionTitleDark}>
                  標記為已提前結清
                </Text>
                <Text style={styles.lifecycleOptionDescDark}>
                  剩餘本金歸零、取消提醒並移至歷史封存區
                </Text>
              </View>
            </Pressable>

            <Pressable
              style={styles.lifecycleCancelBtn}
              onPress={() => setLifecycleLoan(null)}
            >
              <Text style={styles.lifecycleCancelText}>取消</Text>
            </Pressable>
          </View>
        </View>
      </Modal>

      {/* Add / Edit Loan Modal */}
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
              {editingLoan ? '編輯貸款' : '新增貸款'}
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
            {!editingLoan ? (
              <View style={styles.ongoingTipBox}>
                <Text style={styles.ongoingTipText}>
                  💡 已繳一段時間的貸款：直接填入網銀今天的「目前剩餘本金」與「剩餘期數」，就能無痛接續追蹤！
                </Text>
              </View>
            ) : null}

            <View style={styles.fieldBlock}>
              <Text style={styles.fieldLabel}>貸款類型</Text>
              <View style={styles.typeGrid}>
                {LOAN_TYPES.map((t) => {
                  const active = loanType === t.key;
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
                        setLoanType(t.key);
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
              <Text style={styles.fieldLabel}>貸款名稱</Text>
              <TextInput
                style={styles.textInput}
                value={name}
                onChangeText={setName}
                placeholder="例：國泰房貸、LINE Bank 信貸、和潤車貸"
                placeholderTextColor={Colors.inkMuted}
              />
            </View>

            <View style={styles.fieldRow}>
              <View style={[styles.fieldBlock, { flex: 1 }]}>
                <Text style={styles.fieldLabel}>貸款總額 (NT$)</Text>
                <TextInput
                  style={styles.textInput}
                  value={principalTotalText}
                  onChangeText={(t) => {
                    const cleaned = t.replace(/[^0-9]/g, '');
                    setPrincipalTotalText(cleaned);
                    if (!editingLoan && !remainingPrincipalText) {
                      setRemainingPrincipalText(cleaned);
                    }
                  }}
                  placeholder="例：10000000"
                  placeholderTextColor={Colors.inkMuted}
                  keyboardType="number-pad"
                />
              </View>
              <View style={[styles.fieldBlock, { flex: 1 }]}>
                <Text style={styles.fieldLabel}>目前剩餘本金 (NT$)</Text>
                <TextInput
                  style={styles.textInput}
                  value={remainingPrincipalText}
                  onChangeText={(t) =>
                    setRemainingPrincipalText(t.replace(/[^0-9]/g, ''))
                  }
                  placeholder="例：8500000"
                  placeholderTextColor={Colors.inkMuted}
                  keyboardType="number-pad"
                />
              </View>
            </View>

            {/* Original Total Loan Term (drives accurate monthly payment + remaining months!) */}
            <View style={styles.fieldBlock}>
              <View style={styles.labelWithAction}>
                <Text style={styles.fieldLabel}>
                  原貸款總年限 / 總期數（選填，點選自動試算）
                </Text>
                <Pressable
                  onPress={() => {
                    Haptics.selectionAsync();
                    calcFromOriginalTotalMonths(
                      Number(originalTotalMonthsText) || 0,
                      false
                    );
                  }}
                  hitSlop={8}
                >
                  <Text style={styles.calcLink}>依總年限重算</Text>
                </Pressable>
              </View>
              <View style={styles.remindChipsRow}>
                {[
                  { label: '3年(36)', months: 36 },
                  { label: '5年(60)', months: 60 },
                  { label: '7年(84)', months: 84 },
                  { label: '10年(120)', months: 120 },
                  { label: '20年(240)', months: 240 },
                  { label: '30年(360)', months: 360 },
                  { label: '40年(480)', months: 480 },
                ].map((opt) => {
                  const active = String(opt.months) === originalTotalMonthsText;
                  return (
                    <Pressable
                      key={opt.label}
                      style={[
                        styles.remindChip,
                        active && styles.remindChipActive,
                      ]}
                      onPress={() => {
                        Haptics.selectionAsync();
                        setOriginalTotalMonthsText(String(opt.months));
                        calcFromOriginalTotalMonths(opt.months, true);
                      }}
                    >
                      <Text
                        style={[
                          styles.remindChipText,
                          active && styles.remindChipTextActive,
                        ]}
                      >
                        {opt.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
              {monthsCalcNote ? (
                <Text style={styles.monthsCalcNoteText}>{monthsCalcNote}</Text>
              ) : null}
            </View>

            <View style={styles.fieldRow}>
              <View style={[styles.fieldBlock, { flex: 1 }]}>
                <Text style={styles.fieldLabel}>年利率 (%)</Text>
                <TextInput
                  style={styles.textInput}
                  value={annualRateText}
                  onChangeText={(t) => {
                    setAnnualRateText(t.replace(/[^0-9.]/g, ''));
                    setMonthsCalcNote(null);
                  }}
                  placeholder="2.18"
                  placeholderTextColor={Colors.inkMuted}
                  keyboardType="decimal-pad"
                />
              </View>
              <View style={[styles.fieldBlock, { flex: 1 }]}>
                <View style={styles.labelWithAction}>
                  <Text style={styles.fieldLabel}>剩餘期數 (月)</Text>
                  <Pressable onPress={handleAutoCalcMonths} hitSlop={8}>
                    <Text style={styles.calcLink}>由月繳反推</Text>
                  </Pressable>
                </View>
                <TextInput
                  style={styles.textInput}
                  value={remainingMonthsText}
                  onChangeText={(t) => {
                    setRemainingMonthsText(t.replace(/[^0-9]/g, ''));
                    setMonthsCalcNote(null);
                  }}
                  placeholder="例：109"
                  placeholderTextColor={Colors.inkMuted}
                  keyboardType="number-pad"
                />
              </View>
            </View>

            {/* Grace Period (寬限期只還利息) */}
            <View style={styles.fieldBlock}>
              <Text style={styles.fieldLabel}>寬限期設定（前 N 年只還利息，選填）</Text>
              <View style={styles.remindChipsRow}>
                {[
                  { label: '無寬限', months: 0 },
                  { label: '1年', months: 12 },
                  { label: '2年', months: 24 },
                  { label: '3年', months: 36 },
                  { label: '5年(新青安)', months: 60 },
                ].map((opt) => {
                  const active = String(opt.months) === graceMonthsText;
                  return (
                    <Pressable
                      key={opt.label}
                      style={[
                        styles.remindChip,
                        active && styles.remindChipActive,
                      ]}
                      onPress={() => {
                        Haptics.selectionAsync();
                        setGraceMonthsText(String(opt.months));
                      }}
                    >
                      <Text
                        style={[
                          styles.remindChipText,
                          active && styles.remindChipTextActive,
                        ]}
                      >
                        {opt.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
              <TextInput
                style={styles.textInput}
                value={graceMonthsText}
                onChangeText={(t) =>
                  setGraceMonthsText(t.replace(/[^0-9]/g, ''))
                }
                placeholder="剩餘寬限期月數（0 表示無寬限期）"
                placeholderTextColor={Colors.inkMuted}
                keyboardType="number-pad"
                maxLength={3}
              />
              {liveGracePreview && liveGracePreview.graceMonths > 0 ? (
                <View style={styles.gracePreviewBox}>
                  <Text style={styles.gracePreviewText}>
                    寬限期月繳（只還息）：
                    {formatCurrency(liveGracePreview.gracePayment)} / 月
                  </Text>
                  <Text style={styles.gracePreviewSub}>
                    寬限期結束後預估月繳（本息攤還）：
                    {formatCurrency(liveGracePreview.postGracePayment)} / 月
                  </Text>
                </View>
              ) : null}
            </View>

            <View style={styles.fieldBlock}>
              <View style={styles.labelWithAction}>
                <Text style={styles.fieldLabel}>
                  每月還款金額 (NT$)
                  {Number(graceMonthsText) > 0 ? '（寬限期月繳）' : ''}
                </Text>
                <Pressable onPress={handleAutoCalcPayment}>
                  <Text style={styles.calcLink}>
                    {Number(graceMonthsText) > 0
                      ? '試算寬限期月繳'
                      : '本息平均自動試算'}
                  </Text>
                </Pressable>
              </View>
              <TextInput
                style={styles.textInput}
                value={monthlyPaymentText}
                onChangeText={(t) =>
                  setMonthlyPaymentText(t.replace(/[^0-9]/g, ''))
                }
                placeholder="可手填或點右上角自動試算"
                placeholderTextColor={Colors.inkMuted}
                keyboardType="number-pad"
              />
            </View>

            <View style={styles.fieldRow}>
              <View style={[styles.fieldBlock, { width: 120 }]}>
                <Text style={styles.fieldLabel}>每月扣款日</Text>
                <TextInput
                  style={styles.textInput}
                  value={paymentDayText}
                  onChangeText={(t) =>
                    setPaymentDayText(t.replace(/[^0-9]/g, ''))
                  }
                  placeholder="15"
                  placeholderTextColor={Colors.inkMuted}
                  keyboardType="number-pad"
                  maxLength={2}
                />
              </View>
              <View style={[styles.fieldBlock, { flex: 1 }]}>
                <Text style={styles.fieldLabel}>備註（選填）</Text>
                <TextInput
                  style={styles.textInput}
                  value={note}
                  onChangeText={setNote}
                  placeholder="例：寬限期至 2028"
                  placeholderTextColor={Colors.inkMuted}
                />
              </View>
            </View>

            {/* Reminder Settings Card */}
            <View style={styles.reminderCard}>
              <View style={styles.reminderHeader}>
                <View style={{ flex: 1, marginRight: 10 }}>
                  <Text style={styles.reminderTitle}>
                    扣款前通知確認銀行餘額
                  </Text>
                  <Text style={styles.reminderSub}>
                    每月{' '}
                    {computeReminderDayOfMonth(
                      Number(paymentDayText) || 15,
                      Number(remindDaysText) || 0
                    )}{' '}
                    號早上 09:00 發送本機提醒通知
                  </Text>
                </View>
                <Switch
                  value={remindEnabled}
                  onValueChange={(val) => {
                    Haptics.selectionAsync();
                    setRemindEnabled(val);
                  }}
                  trackColor={{ false: '#CBD5E1', true: '#5EEAD4' }}
                  thumbColor={remindEnabled ? Colors.primary : '#F8FAFC'}
                />
              </View>

              {remindEnabled ? (
                <View style={styles.reminderBody}>
                  <Text style={styles.fieldLabel}>提前幾天通知（0 = 當天）</Text>
                  <View style={styles.remindChipsRow}>
                    {[0, 1, 2, 3, 5, 7].map((d) => {
                      const active = String(d) === remindDaysText;
                      return (
                        <Pressable
                          key={d}
                          style={[
                            styles.remindChip,
                            active && styles.remindChipActive,
                          ]}
                          onPress={() => {
                            Haptics.selectionAsync();
                            setRemindDaysText(String(d));
                          }}
                        >
                          <Text
                            style={[
                              styles.remindChipText,
                              active && styles.remindChipTextActive,
                            ]}
                          >
                            {d === 0 ? '當天' : `前${d}天`}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                  <TextInput
                    style={styles.textInput}
                    value={remindDaysText}
                    onChangeText={(t) =>
                      setRemindDaysText(t.replace(/[^0-9]/g, ''))
                    }
                    placeholder="自訂提前天數（0~15）"
                    placeholderTextColor={Colors.inkMuted}
                    keyboardType="number-pad"
                    maxLength={2}
                  />
                </View>
              ) : null}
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
    gap: 10,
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
    fontSize: 15,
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
  loanCard: {
    flexDirection: 'row',
    backgroundColor: Colors.surface,
    borderRadius: 16,
    marginBottom: 12,
    overflow: 'hidden',
    ...Shadows.card,
  },
  loanCardPaused: {
    opacity: 0.65,
  },
  accentBar: {
    width: 5,
  },
  loanBody: {
    flex: 1,
    padding: 14,
  },
  topRow: {
    marginBottom: 8,
  },
  titleWrap: {
    gap: 4,
  },
  titleLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  typePill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  typePillText: {
    fontSize: 11,
    fontWeight: '700',
  },
  loanName: {
    fontSize: 16,
    fontWeight: '700',
    color: Colors.ink,
    flex: 1,
  },
  graceBadge: {
    backgroundColor: Colors.warningLight,
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 6,
  },
  graceBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: Colors.warning,
  },
  loanMeta: {
    fontSize: 12,
    color: Colors.inkSecondary,
  },
  remindRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 4,
    backgroundColor: Colors.primaryLight,
    alignSelf: 'flex-start',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  remindBadgeText: {
    fontSize: 11,
    fontWeight: '600',
    color: Colors.primaryDark,
  },
  priceRow: {
    marginBottom: 10,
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
  splitHint: {
    fontSize: 11,
    color: Colors.inkMuted,
    marginTop: 2,
    fontVariant: ['tabular-nums'],
  },
  progressSection: {
    marginBottom: 12,
  },
  progressLabelRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 5,
  },
  progressText: {
    fontSize: 12,
    color: Colors.inkSecondary,
    fontVariant: ['tabular-nums'],
  },
  progressPct: {
    fontSize: 12,
    fontWeight: '700',
    color: Colors.ink,
    fontVariant: ['tabular-nums'],
  },
  progressTrack: {
    height: 7,
    borderRadius: 4,
    backgroundColor: Colors.surfaceMuted,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: 4,
  },
  rateScheduleBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: Colors.surfaceMuted,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    marginBottom: 10,
  },
  rateScheduleBarActive: {
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
  },
  rateScheduleBarText: {
    flex: 1,
    fontSize: 12,
    fontWeight: '600',
    color: Colors.inkSecondary,
  },
  rateScheduleBarTextActive: {
    color: '#B45309',
    fontWeight: '700',
  },
  actionsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: Colors.border,
    paddingTop: 10,
    gap: 6,
  },
  leftActionGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  payBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: Colors.primaryLight,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 10,
  },
  payBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: Colors.primaryDark,
  },
  lifecycleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: Colors.surfaceMuted,
    paddingHorizontal: 9,
    paddingVertical: 7,
    borderRadius: 10,
  },
  lifecycleBtnText: {
    fontSize: 12,
    fontWeight: '600',
    color: Colors.inkSecondary,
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
    backgroundColor: Colors.surface,
    borderRadius: 14,
    padding: 12,
    marginBottom: 8,
    opacity: 0.82,
    ...Shadows.card,
  },
  archiveStatusPill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
  archiveStatusText: {
    fontSize: 11,
    fontWeight: '700',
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
  lifecycleBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.5)',
    justifyContent: 'center',
    padding: 20,
  },
  lifecycleCard: {
    backgroundColor: Colors.surface,
    borderRadius: 20,
    padding: 20,
    gap: 10,
  },
  lifecycleTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: Colors.ink,
  },
  lifecycleSub: {
    fontSize: 12,
    color: Colors.inkSecondary,
    lineHeight: 18,
    marginBottom: 4,
  },
  lifecycleOptionPrimary: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: Colors.primary,
    borderRadius: 14,
    padding: 14,
  },
  lifecycleOptionTitleLight: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  lifecycleOptionDescLight: {
    fontSize: 11,
    color: '#CCFBF1',
    marginTop: 2,
    lineHeight: 16,
  },
  lifecycleOptionSecondary: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: Colors.successLight,
    borderRadius: 14,
    padding: 14,
  },
  lifecycleOptionTitleDark: {
    fontSize: 14,
    fontWeight: '700',
    color: Colors.ink,
  },
  lifecycleOptionDescDark: {
    fontSize: 11,
    color: Colors.inkSecondary,
    marginTop: 2,
  },
  lifecycleCancelBtn: {
    alignItems: 'center',
    paddingVertical: 10,
    marginTop: 2,
  },
  lifecycleCancelText: {
    fontSize: 14,
    fontWeight: '600',
    color: Colors.inkMuted,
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
  typeGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  typeOption: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: Colors.surface,
    borderWidth: 1.5,
    borderColor: Colors.border,
  },
  typeOptionText: {
    fontSize: 13,
    color: Colors.inkSecondary,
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
  reminderCard: {
    backgroundColor: Colors.surface,
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: Colors.border,
    marginBottom: 16,
  },
  reminderHeader: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  reminderTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: Colors.ink,
  },
  reminderSub: {
    fontSize: 12,
    color: Colors.inkMuted,
    marginTop: 2,
  },
  reminderBody: {
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: Colors.border,
  },
  remindChipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 10,
  },
  remindChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: Colors.surfaceMuted,
  },
  remindChipActive: {
    backgroundColor: Colors.primary,
  },
  remindChipText: {
    fontSize: 12,
    fontWeight: '600',
    color: Colors.inkSecondary,
  },
  remindChipTextActive: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  gracePreviewBox: {
    marginTop: 8,
    backgroundColor: Colors.warningLight,
    borderRadius: 10,
    padding: 10,
  },
  gracePreviewText: {
    fontSize: 12,
    fontWeight: '700',
    color: Colors.warning,
    fontVariant: ['tabular-nums'],
  },
  gracePreviewSub: {
    fontSize: 11,
    color: Colors.inkSecondary,
    marginTop: 2,
    fontVariant: ['tabular-nums'],
  },
  quickTermLabel: {
    fontSize: 11.5,
    fontWeight: '600',
    color: Colors.inkMuted,
    marginBottom: 6,
  },
  monthsCalcNoteText: {
    fontSize: 12,
    fontWeight: '700',
    color: Colors.primaryDark,
    marginTop: 2,
    backgroundColor: Colors.primaryLight,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 9,
  },
});
