import {
  DividendCalculation,
  DividendFrequency,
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
