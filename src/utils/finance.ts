import {
  DividendCalculation,
  DividendFrequency,
  LoanRateChange,
  StockDividend,
} from '../types';

export const NHI_THRESHOLD = 20000;
export const NHI_RATE = 0.0211; // 台灣二代健保補充保費 2.11%

export function getPayoutsPerYear(frequency: DividendFrequency): number {
  switch (frequency) {
    case 'monthly':
      return 12;
    case 'quarterly':
      return 4;
    case 'semiannual':
      return 2;
    case 'yearly':
    default:
      return 1;
  }
}

export function getFrequencyLabel(frequency: DividendFrequency): string {
  switch (frequency) {
    case 'monthly':
      return '月配';
    case 'quarterly':
      return '季配';
    case 'semiannual':
      return '半年配';
    case 'yearly':
    default:
      return '年配';
  }
}

/**
 * 計算單次配息實際入袋金額（扣除匯費與二代健保補充保費）與年化/月均被動收入
 */
export function calculateDividendPayout(
  item: Pick<
    StockDividend,
    'shares' | 'dividend_per_share' | 'frequency' | 'remittance_fee' | 'apply_nhi'
  >
): DividendCalculation {
  const shares = Math.max(0, Math.round(item.shares));
  const grossAmount = Math.round(shares * item.dividend_per_share);
  const remittanceFee = grossAmount > 0 ? Math.max(0, Math.round(item.remittance_fee)) : 0;
  const nhiFee =
    item.apply_nhi === 1 && grossAmount >= NHI_THRESHOLD
      ? Math.round(grossAmount * NHI_RATE)
      : 0;
  const netAmount = Math.max(0, grossAmount - remittanceFee - nhiFee);
  const payoutsPerYear = getPayoutsPerYear(item.frequency);
  const annualNet = netAmount * payoutsPerYear;
  const monthlyAvgNet = annualNet / 12;

  return {
    shares,
    grossAmount,
    remittanceFee,
    nhiFee,
    netAmount,
    payoutsPerYear,
    annualNet,
    monthlyAvgNet,
  };
}

/**
 * 標準本息平均攤還法：依本金、年利率(%)、期數(月) 試算每月應繳金額
 */
export function calculateMonthlyAmortization(
  principal: number,
  annualRatePercent: number,
  months: number
): number {
  if (principal <= 0 || months <= 0) return 0;
  const monthlyRate = annualRatePercent / 100 / 12;
  if (monthlyRate <= 0) {
    return Math.round(principal / months);
  }
  const factor = Math.pow(1 + monthlyRate, months);
  return Math.round((principal * monthlyRate * factor) / (factor - 1));
}

/**
 * 反向推算剩餘期數(月)：依目前剩餘本金、年利率(%)、每月還款金額，以本息平均攤還公式反推還清期數
 * 若每月還款金額小於等於單月利息則無法攤還本金，回傳 null
 */
export function estimateRemainingMonths(
  remainingPrincipal: number,
  annualRatePercent: number,
  monthlyPayment: number,
  graceMonthsRemaining: number = 0
): number | null {
  if (remainingPrincipal <= 0 || monthlyPayment <= 0) return null;
  const grace = Math.max(0, Math.round(graceMonthsRemaining));
  const monthlyRate = Math.max(0, annualRatePercent) / 100 / 12;

  if (monthlyRate <= 0) {
    return Math.max(1, Math.ceil(remainingPrincipal / monthlyPayment)) + grace;
  }

  const monthlyInterest = remainingPrincipal * monthlyRate;
  if (monthlyPayment <= monthlyInterest) {
    return null;
  }

  const rawMonths =
    -Math.log(1 - monthlyInterest / monthlyPayment) / Math.log(1 + monthlyRate);
  if (!Number.isFinite(rawMonths) || rawMonths <= 0) return null;
  return Math.max(1, Math.round(rawMonths)) + grace;
}

/**
 * 寬限期只還利息：計算每月應繳利息
 */
export function calculateGraceInterestPayment(
  remainingPrincipal: number,
  annualRatePercent: number
): number {
  if (remainingPrincipal <= 0 || annualRatePercent <= 0) return 0;
  return Math.round(remainingPrincipal * (annualRatePercent / 100 / 12));
}

/**
 * 計算寬限期結束後的每月本息平均攤還金額
 */
export function calculatePostGracePayment(
  remainingPrincipal: number,
  annualRatePercent: number,
  remainingTotalMonths: number,
  graceMonthsRemaining: number
): number {
  const amortMonths = Math.max(1, remainingTotalMonths - Math.max(0, graceMonthsRemaining));
  return calculateMonthlyAmortization(remainingPrincipal, annualRatePercent, amortMonths);
}

/**
 * 估算本月還款中的「利息」與「還本金」部分（支援寬限期只還利息）
 */
export function splitLoanPayment(
  remainingPrincipal: number,
  annualRatePercent: number,
  monthlyPayment: number,
  graceMonthsRemaining: number = 0
): { interestPart: number; principalPart: number; nextPrincipal: number } {
  const monthlyRate = Math.max(0, annualRatePercent) / 100 / 12;
  if (graceMonthsRemaining > 0) {
    const interestPart =
      monthlyPayment > 0
        ? Math.round(monthlyPayment)
        : Math.round(remainingPrincipal * monthlyRate);
    return {
      interestPart,
      principalPart: 0,
      nextPrincipal: Math.round(remainingPrincipal),
    };
  }
  const interestPart = Math.round(remainingPrincipal * monthlyRate);
  const principalPart = Math.max(0, Math.round(monthlyPayment - interestPart));
  const nextPrincipal = Math.max(0, Math.round(remainingPrincipal - principalPart));
  return { interestPart, principalPart, nextPrincipal };
}

// ==========================================
// 多段機動利率（升降息）攤還試算引擎
// ==========================================

export interface LoanScheduleRow {
  term: number; // 第幾期 (1-based)
  annualRate: number;
  payment: number;
  principalPart: number;
  interestPart: number;
  endingBalance: number;
  isGrace: boolean;
  rateChanged: boolean;
  rateNote?: string;
}

export interface LoanScheduleStage {
  startTerm: number;
  endTerm: number;
  annualRate: number;
  monthlyPayment: number;
  paymentDiffFromPrev: number | null;
  isGraceStage: boolean;
  totalInterestInStage: number;
  totalPrincipalInStage: number;
  note?: string;
}

export interface LoanScheduleSimulation {
  rows: LoanScheduleRow[];
  stages: LoanScheduleStage[];
  totalPayment: number;
  totalPrincipal: number;
  totalInterest: number;
  baselineInterest: number;
  interestDelta: number;
  immediateRate: number;
  immediatePayment: number;
}

/**
 * 解析並正規化多段利率調整排程（依 start_term 升冪，同 start_term 保留最後一筆）
 */
export function normalizeLoanRateSchedule(
  raw?: LoanRateChange[] | string | null
): LoanRateChange[] {
  let list: unknown[] = [];
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return [];
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) list = parsed;
    } catch {
      return [];
    }
  } else if (Array.isArray(raw)) {
    list = raw;
  }

  const byTerm = new Map<number, LoanRateChange>();
  for (let idx = 0; idx < list.length; idx++) {
    const item = list[idx] as Partial<LoanRateChange> | null;
    if (!item || typeof item !== 'object') continue;
    const startTerm = Math.max(1, Math.round(Number(item.start_term) || 0));
    const rate = Number(item.annual_rate);
    if (!Number.isFinite(rate) || rate < 0 || rate > 100) continue;
    const roundedRate = Math.round(rate * 10000) / 10000;
    byTerm.set(startTerm, {
      id:
        typeof item.id === 'string' && item.id.trim()
          ? item.id.trim()
          : `rc_${startTerm}_${idx}`,
      start_term: startTerm,
      annual_rate: roundedRate,
      note: typeof item.note === 'string' ? item.note.trim() : '',
    });
  }

  return Array.from(byTerm.values()).sort((a, b) => a.start_term - b.start_term);
}

/**
 * 推算貸款的總期數、已繳期數與下一期（1-based）
 */
export function getLoanTermInfo(loan: {
  total_months?: number;
  remaining_months: number;
}): {
  totalMonths: number;
  paidMonths: number;
  nextTerm: number;
} {
  const remaining = Math.max(0, Math.round(loan.remaining_months || 0));
  const totalMonths = Math.max(
    remaining,
    Math.round(loan.total_months || 0),
    1
  );
  const paidMonths = Math.max(0, totalMonths - remaining);
  const nextTerm = remaining > 0 ? paidMonths + 1 : totalMonths;
  return { totalMonths, paidMonths, nextTerm };
}

function runSingleSchedule(params: {
  remainingPrincipal: number;
  remainingMonths: number;
  totalMonths: number;
  baseAnnualRate: number;
  currentMonthlyPayment: number;
  graceMonthsRemaining: number;
  rateSchedule: LoanRateChange[];
}): {
  rows: LoanScheduleRow[];
  totalPayment: number;
  totalPrincipal: number;
  totalInterest: number;
  immediateRate: number;
  immediatePayment: number;
} {
  const balanceStart = Math.max(0, Math.round(params.remainingPrincipal || 0));
  const remainingMonths = Math.max(0, Math.round(params.remainingMonths || 0));
  const baseRate = Math.max(0, Number(params.baseAnnualRate) || 0);
  if (balanceStart <= 0 || remainingMonths <= 0) {
    return {
      rows: [],
      totalPayment: 0,
      totalPrincipal: 0,
      totalInterest: 0,
      immediateRate: baseRate,
      immediatePayment: Math.max(0, Math.round(params.currentMonthlyPayment || 0)),
    };
  }

  const normalized = normalizeLoanRateSchedule(params.rateSchedule);
  const { nextTerm } = getLoanTermInfo({
    total_months: params.totalMonths,
    remaining_months: remainingMonths,
  });

  const ruleMap = new Map<number, LoanRateChange>();
  let latestEffectiveRule: LoanRateChange | null = null;
  for (const r of normalized) {
    ruleMap.set(r.start_term, r);
    if (r.start_term <= nextTerm) {
      latestEffectiveRule = r;
    }
  }

  let balance = balanceStart;
  let graceLeft = Math.min(
    Math.max(0, remainingMonths - 1),
    Math.max(0, Math.round(params.graceMonthsRemaining || 0))
  );

  let currentRate = latestEffectiveRule ? latestEffectiveRule.annual_rate : baseRate;
  const startRateChanged =
    latestEffectiveRule !== null &&
    (latestEffectiveRule.start_term === nextTerm ||
      Math.abs(latestEffectiveRule.annual_rate - baseRate) > 1e-6);

  let currentPayment =
    !startRateChanged && params.currentMonthlyPayment > 0
      ? Math.round(params.currentMonthlyPayment)
      : graceLeft > 0
        ? calculateGraceInterestPayment(balance, currentRate)
        : calculateMonthlyAmortization(balance, currentRate, remainingMonths);

  const rows: LoanScheduleRow[] = [];
  let totalPayment = 0;
  let totalPrincipal = 0;
  let totalInterest = 0;
  let prevWasGrace = graceLeft > 0;

  for (let i = 0; i < remainingMonths; i++) {
    const term = nextTerm + i;
    const periodsLeft = remainingMonths - i;
    const ruleAtTerm = ruleMap.get(term);

    let rateChanged = false;
    let rateNote: string | undefined;

    if (i === 0 && startRateChanged && latestEffectiveRule) {
      rateChanged = true;
      rateNote = latestEffectiveRule.note || undefined;
    } else if (i > 0 && ruleAtTerm) {
      currentRate = ruleAtTerm.annual_rate;
      currentPayment =
        graceLeft > 0
          ? calculateGraceInterestPayment(balance, currentRate)
          : calculateMonthlyAmortization(balance, currentRate, periodsLeft);
      rateChanged = true;
      rateNote = ruleAtTerm.note || undefined;
    }

    // 寬限期剛結束，切換為本息平均攤還
    if (i > 0 && prevWasGrace && graceLeft === 0) {
      currentPayment = calculateMonthlyAmortization(
        balance,
        currentRate,
        periodsLeft
      );
    }

    const monthlyRate = currentRate / 100 / 12;
    const isGrace = graceLeft > 0;
    let interestPart = 0;
    let principalPart = 0;
    let payment = 0;

    if (isGrace) {
      interestPart = Math.round(balance * monthlyRate);
      principalPart = 0;
      payment = interestPart;
      graceLeft--;
    } else if (periodsLeft === 1) {
      // 最後一期精確結清剩餘本金
      interestPart = Math.round(balance * monthlyRate);
      principalPart = Math.round(balance);
      payment = principalPart + interestPart;
    } else {
      interestPart = Math.round(balance * monthlyRate);
      principalPart = Math.min(
        balance,
        Math.max(0, Math.round(currentPayment - interestPart))
      );
      payment = principalPart + interestPart;
    }

    balance = Math.max(0, Math.round(balance - principalPart));
    totalPayment += payment;
    totalPrincipal += principalPart;
    totalInterest += interestPart;
    prevWasGrace = isGrace;

    rows.push({
      term,
      annualRate: currentRate,
      payment,
      principalPart,
      interestPart,
      endingBalance: balance,
      isGrace,
      rateChanged,
      rateNote,
    });
  }

  return {
    rows,
    totalPayment,
    totalPrincipal,
    totalInterest,
    immediateRate: rows[0]?.annualRate ?? currentRate,
    immediatePayment: rows[0]?.payment ?? currentPayment,
  };
}

/**
 * 模擬多段機動利率（升降息）下的完整剩餘期數攤還表、各階段月繳摘要與總利息差額
 */
export function simulateLoanSchedule(params: {
  remainingPrincipal: number;
  remainingMonths: number;
  totalMonths: number;
  baseAnnualRate: number;
  currentMonthlyPayment: number;
  graceMonthsRemaining: number;
  rateSchedule: LoanRateChange[];
}): LoanScheduleSimulation {
  const main = runSingleSchedule(params);
  const baseline = runSingleSchedule({
    ...params,
    rateSchedule: [],
  });

  // 依「利率變化」或「寬限期結束切換」切分各階段摘要
  const stages: LoanScheduleStage[] = [];
  for (const row of main.rows) {
    const last = stages[stages.length - 1];
    const shouldStartNewStage =
      !last ||
      row.rateChanged ||
      last.isGraceStage !== row.isGrace ||
      Math.abs(last.annualRate - row.annualRate) > 1e-6;

    if (shouldStartNewStage) {
      const prevPayment = last ? last.monthlyPayment : null;
      stages.push({
        startTerm: row.term,
        endTerm: row.term,
        annualRate: row.annualRate,
        monthlyPayment: row.payment,
        paymentDiffFromPrev:
          prevPayment !== null ? row.payment - prevPayment : null,
        isGraceStage: row.isGrace,
        totalInterestInStage: row.interestPart,
        totalPrincipalInStage: row.principalPart,
        note: row.rateNote,
      });
    } else {
      last.endTerm = row.term;
      last.totalInterestInStage += row.interestPart;
      last.totalPrincipalInStage += row.principalPart;
    }
  }

  return {
    rows: main.rows,
    stages,
    totalPayment: main.totalPayment,
    totalPrincipal: main.totalPrincipal,
    totalInterest: main.totalInterest,
    baselineInterest: baseline.totalInterest,
    interestDelta: main.totalInterest - baseline.totalInterest,
    immediateRate: main.immediateRate,
    immediatePayment: main.immediatePayment,
  };
}
