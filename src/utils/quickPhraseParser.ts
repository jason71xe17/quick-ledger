import { classifyExpense } from './classifier';
import { TransactionType } from '../types';

export interface ParsedQuickPhrase {
  amount: number;
  txType: TransactionType;
  category: string;
  note: string;
  dateStr: string; // YYYY-MM-DD (local)
  dateLabel: string; // 今天 / 昨天 / 前天 / M/D
  createdAt: string; // ISO string
}

const BRAND_NUMBER_TOKENS = [
  '7-eleven',
  '7-11',
  '50嵐',
  '85度c',
  '85度',
  '3c',
  '24h',
  '55688',
  '101',
];

const INCOME_RULES: Array<{ category: string; keywords: string[] }> = [
  { category: 'inc_salary', keywords: ['薪水', '薪資', '月薪', '工資'] },
  { category: 'inc_bonus', keywords: ['獎金', '年終', '分紅', '紅包', '津貼'] },
  { category: 'inc_dividend', keywords: ['股息', '股利', '配息'] },
  { category: 'inc_invest', keywords: ['投資獲利', '賣股', '獲利', '利息'] },
  { category: 'inc_side', keywords: ['接案', '兼職', '副業', '外快', '稿費', '顧問'] },
  {
    category: 'inc_other',
    keywords: ['退稅', '退款', '回饋', '發票中獎', '中獎', '現金回饋'],
  },
];

function classifyIncome(text: string): string | null {
  const lower = text.trim().toLowerCase();
  for (const rule of INCOME_RULES) {
    for (const kw of rule.keywords) {
      if (lower.includes(kw.toLowerCase())) return rule.category;
    }
  }
  if (
    lower.includes('收入') ||
    lower.includes('入帳') ||
    lower.includes('收到')
  ) {
    return 'inc_other';
  }
  return null;
}

function toLocalYmd(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function buildIsoForYmd(ymd: string): string {
  const now = new Date();
  const todayYmd = toLocalYmd(now);
  if (ymd === todayYmd) return now.toISOString();
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 12, 0, 0).toISOString();
}

/**
 * 解析口語或一句話記帳，例如：
 * - "7-11 拿鐵 55"
 * - "昨天牛肉麵 180"
 * - "50嵐四季春 40元"
 * - "12/25 聚餐 1200"
 * - "薪水 52000"
 */
export function parseQuickPhrase(raw: string): ParsedQuickPhrase | null {
  const text = raw.replace(/\r|\n/g, ' ').replace(/\s+/g, ' ').trim();
  if (!text) return null;

  let working = text;
  const now = new Date();
  let targetDate = new Date(now);
  let dateLabel = '今天';

  if (working.includes('前天')) {
    targetDate.setDate(now.getDate() - 2);
    dateLabel = '前天';
    working = working.replace(/前天/g, ' ');
  } else if (working.includes('昨天') || working.includes('昨日')) {
    targetDate.setDate(now.getDate() - 1);
    dateLabel = '昨天';
    working = working.replace(/昨天|昨日/g, ' ');
  } else if (working.includes('今天') || working.includes('今日')) {
    dateLabel = '今天';
    working = working.replace(/今天|今日/g, ' ');
  } else {
    const mdMatch = working.match(
      /(?:^|\s)(\d{1,2})[\/月](\d{1,2})[日號]?(?=\s|$)/
    );
    if (mdMatch) {
      const mo = Number(mdMatch[1]);
      const da = Number(mdMatch[2]);
      if (mo >= 1 && mo <= 12 && da >= 1 && da <= 31) {
        targetDate = new Date(now.getFullYear(), mo - 1, da);
        dateLabel = `${mo}/${da}`;
        working = working.replace(mdMatch[0], ' ');
      }
    }
  }

  // 遮罩含數字的品牌名，避免誤把 7-11 或 50嵐 當成金額
  let masked = working;
  for (const brand of BRAND_NUMBER_TOKENS) {
    const escaped = brand.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    masked = masked.replace(
      new RegExp(escaped, 'gi'),
      ' '.repeat(brand.length)
    );
  }

  const matches = Array.from(
    masked.matchAll(
      /(?:NT\$|NTD|TWD|\$|＄)?\s*(\d[\d,]*(?:\.\d+)?)\s*(?:元|塊錢|塊)?/gi
    )
  );
  if (matches.length === 0) return null;

  // 取最後一組數字作為金額（符合「2杯拿鐵 160」「7-11 便當 89」中文語序）
  const chosen = matches[matches.length - 1];
  const amount = Math.round(Number(chosen[1].replace(/,/g, '')));
  if (!Number.isFinite(amount) || amount <= 0 || amount >= 100_000_000) {
    return null;
  }

  const idx = chosen.index ?? 0;
  const noteRaw = (
    working.slice(0, idx) +
    ' ' +
    working.slice(idx + chosen[0].length)
  )
    .replace(/\s+/g, ' ')
    .replace(/^[-,，。:：\s]+|[-,，。:：\s]+$/g, '')
    .trim();

  const incomeCat = classifyIncome(noteRaw || working);
  const txType: TransactionType = incomeCat ? 'income' : 'expense';
  const category = incomeCat ?? classifyExpense(noteRaw || working);
  const dateStr = toLocalYmd(targetDate);

  return {
    amount,
    txType,
    category,
    note: noteRaw || (txType === 'income' ? '快速收入' : '快速記帳'),
    dateStr,
    dateLabel,
    createdAt: buildIsoForYmd(dateStr),
  };
}
