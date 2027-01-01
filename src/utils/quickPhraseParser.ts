import { classifyExpense } from './classifier';
import { TransactionType } from '../types';

export interface ParsedQuickPhrase {
  amount: number;
  txType: TransactionType;
  category: string;
  note: string;
  dateStr: string; // YYYY-MM-DD (local)
  dateLabel: string; // 今天 / 昨天 / 前天 / YYYY/M/D or M/D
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
  {
    category: 'inc_side',
    keywords: ['接案', '兼職', '副業', '外快', '稿費', '顧問'],
  },
  {
    category: 'inc_other',
    keywords: ['退稅', '退款', '回饋', '發票中獎', '中獎', '現金回饋'],
  },
];

const WEEKDAY_CHAR_MAP: Record<string, number> = {
  日: 0,
  天: 0,
  一: 1,
  二: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
};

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

function smartResolveYear(
  now: Date,
  explicitYear: number | null,
  month: number,
  day: number,
  hasLastYearHint: boolean
): number {
  if (explicitYear) return explicitYear;
  if (hasLastYearHint) return now.getFullYear() - 1;
  const candidate = new Date(now.getFullYear(), month - 1, day);
  // 若該月日在今年已經超過未來 7 天（例如 1 月補記 12/10），自動判定為去年
  const diffDays = (candidate.getTime() - now.getTime()) / (1000 * 60 * 60 * 24);
  if (diffDays > 7) {
    return now.getFullYear() - 1;
  }
  return now.getFullYear();
}

/**
 * 解析口語或一句話記帳，支援各種補記日期（即使沒有空白也能辨識）：
 * - "7-11 拿鐵 55"
 * - "昨天牛肉麵 180" / "前天" / "大前天"
 * - "12/10 聚餐 1200" / "12月10號買菜500"（跨年自動判斷為去年）
 * - "上週五聚餐 800" / "禮拜三咖啡 85"
 * - "薪水 52000"
 */
export function parseQuickPhrase(raw: string): ParsedQuickPhrase | null {
  const text = raw.replace(/\r|\n/g, ' ').replace(/\s+/g, ' ').trim();
  if (!text) return null;

  let working = text;
  const now = new Date();
  let targetDate = new Date(now);
  let dateLabel = '今天';

  // 1. 完整年月日：2026/12/10 或 2026年12月10日/號
  const ymdMatch = working.match(
    /(20\d{2})\s*[\/年\-]\s*(\d{1,2})\s*[\/月\-]\s*(\d{1,2})\s*[日號]?/
  );
  if (ymdMatch) {
    const yr = Number(ymdMatch[1]);
    const mo = Number(ymdMatch[2]);
    const da = Number(ymdMatch[3]);
    if (mo >= 1 && mo <= 12 && da >= 1 && da <= 31) {
      targetDate = new Date(yr, mo - 1, da);
      dateLabel = yr === now.getFullYear() ? `${mo}/${da}` : `${yr}/${mo}/${da}`;
      working = working.replace(ymdMatch[0], ' ');
    }
  } else {
    // 2. 月日（支援「去年12月10號」、「12月10日」、「12/10」，前後不強制空白）
    const mdZhMatch = working.match(
      /(去年)?\s*(\d{1,2})\s*月\s*(\d{1,2})\s*[日號]?/
    );
    const mdSlashMatch = !mdZhMatch
      ? working.match(/(去年)?\s*(\d{1,2})\/(\d{1,2})(?!\d)/)
      : null;
    const md = mdZhMatch ?? mdSlashMatch;

    if (md) {
      const hasLastYear = Boolean(md[1]);
      const mo = Number(md[2]);
      const da = Number(md[3]);
      if (mo >= 1 && mo <= 12 && da >= 1 && da <= 31) {
        const yr = smartResolveYear(now, null, mo, da, hasLastYear);
        targetDate = new Date(yr, mo - 1, da);
        dateLabel =
          yr === now.getFullYear() ? `${mo}/${da}` : `${yr}/${mo}/${da}`;
        working = working.replace(md[0], ' ');
      }
    } else if (working.includes('大前天')) {
      targetDate.setDate(now.getDate() - 3);
      dateLabel = '大前天';
      working = working.replace(/大前天/g, ' ');
    } else if (working.includes('前天')) {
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
      // 3. 星期幾 / 上週幾 / 禮拜幾
      const wdMatch = working.match(/(上(?:個)?(?:週|周|禮拜|星期)|(?:這(?:個)?|本)?(?:週|周|禮拜|星期))([一二三四五六日天])/);
      if (wdMatch) {
        const isLastWeek = wdMatch[1].startsWith('上');
        const targetWd = WEEKDAY_CHAR_MAP[wdMatch[2]];
        if (targetWd !== undefined) {
          const currentWd = now.getDay();
          let diff = currentWd - targetWd;
          if (isLastWeek) {
            // 上週 X：回到上一個日曆週的星期 X
            const daysSinceMonday = (currentWd + 6) % 7;
            const targetFromMonday = (targetWd + 6) % 7;
            diff = daysSinceMonday + 7 - targetFromMonday;
          } else if (diff < 0) {
            diff += 7;
          }
          targetDate.setDate(now.getDate() - diff);
          dateLabel = `${targetDate.getMonth() + 1}/${targetDate.getDate()}`;
          working = working.replace(wdMatch[0], ' ');
        }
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
