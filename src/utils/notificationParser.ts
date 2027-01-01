import { classifyExpense } from './classifier';
import { getLocalDateString, getLocalISOTimestamp } from './date';

export interface ParsedNotificationExpense {
  amount: number;
  category: string;
  note: string;
  createdAt: string;
  hasExplicitMerchant: boolean;
  bankName?: string;
  cardLast4?: string;
}

const KNOWN_BANKS: Array<{ keyword: string; label: string }> = [
  { keyword: '滙豐', label: '滙豐' },
  { keyword: '匯豐', label: '滙豐' },
  { keyword: 'hsbc', label: '滙豐' },
  { keyword: '國泰', label: '國泰' },
  { keyword: '玉山', label: '玉山' },
  { keyword: '台新', label: '台新' },
  { keyword: '中信', label: '中信' },
  { keyword: '中國信託', label: '中信' },
  { keyword: '富邦', label: '富邦' },
  { keyword: '永豐', label: '永豐' },
  { keyword: '聯邦', label: '聯邦' },
  { keyword: '星展', label: '星展' },
  { keyword: 'dbs', label: '星展' },
  { keyword: '遠東', label: '遠東' },
  { keyword: '第一銀行', label: '一銀' },
  { keyword: '華南', label: '華南' },
  { keyword: '兆豐', label: '兆豐' },
];

const KNOWN_MERCHANTS: string[] = [
  'Uber Eats',
  'Foodpanda',
  '7-ELEVEN',
  '統一超商',
  '全家',
  'FamilyMart',
  '星巴克',
  'Starbucks',
  '路易莎',
  '50嵐',
  '迷客夏',
  '麥當勞',
  '全聯',
  '好市多',
  'Costco',
  '家樂福',
  '屈臣氏',
  '康是美',
  '蝦皮',
  'Shopee',
  'momo',
  'PChome',
  '台灣中油',
  '高鐵',
  'Uber',
  'Netflix',
  'Spotify',
  'YouTube',
  'OpenAI',
  'ChatGPT',
  'Apple.com/Bill',
  'iCloud',
  'LINE Pay',
];

function extractAmount(text: string): number | null {
  const patterns: RegExp[] = [
    // 滙豐格式: 刷卡金額<新臺幣 TWD>371元 或 <新臺幣 TWD>1,250元
    /(?:<|＜)\s*(?:新臺幣|新台幣)?\s*(?:TWD|NTD|NT\$)?\s*(?:>|＞)\s*([\d,]+(?:\.\d+)?)/i,
    // 常見幣別前綴: NT$371 / NTD 1,250 / TWD 371 / 新臺幣371元
    /(?:NT\$|NTD|TWD|新臺幣|新台幣)\s*([\d,]+(?:\.\d+)?)/i,
    // 關鍵字後接金額: 刷卡金額 371元 / 消費金額371 / 總計 $371
    /(?:刷卡金額|消費金額|交易金額|扣款金額|金額為?|總計|合計|Total)\s*[:：]?\s*(?:NT\$|\$)?\s*([\d,]+(?:\.\d+)?)/i,
    // 純數字加「元」: 消費371元 / 刷卡 1,200 元
    /([\d,]+(?:\.\d+)?)\s*元/,
  ];

  for (const regex of patterns) {
    const match = text.match(regex);
    if (match?.[1]) {
      const cleaned = match[1].replace(/,/g, '');
      const val = Math.round(Number(cleaned));
      if (Number.isFinite(val) && val > 0 && val < 10000000) {
        return val;
      }
    }
  }
  return null;
}

function extractDateTime(text: string): string {
  // 2026/12/27 10:35 or 2026-12-27 10:35:00
  const fullMatch = text.match(
    /(\d{4})[\/\-年](\d{1,2})[\/\-月](\d{1,2})[日\sT,]*?(?:(\d{1,2}):(\d{2})(?::(\d{2}))?)?/
  );
  if (fullMatch) {
    const y = Number(fullMatch[1]);
    const m = String(Number(fullMatch[2])).padStart(2, '0');
    const d = String(Number(fullMatch[3])).padStart(2, '0');
    if (fullMatch[4] && fullMatch[5]) {
      const hh = String(Number(fullMatch[4])).padStart(2, '0');
      const mm = String(Number(fullMatch[5])).padStart(2, '0');
      const ss = fullMatch[6] ? String(Number(fullMatch[6])).padStart(2, '0') : '00';
      return `${y}-${m}-${d}T${hh}:${mm}:${ss}`;
    }
    // 只有日期沒有時間時，若就是今天則保留現在時間，方便與 10 分鐘內其他來源去重
    const datePart = `${y}-${m}-${d}`;
    if (datePart === getLocalDateString()) {
      return getLocalISOTimestamp();
    }
    return `${datePart}T12:00:00`;
  }

  return getLocalISOTimestamp();
}

function extractBankName(text: string): string | undefined {
  const lower = text.toLowerCase();
  for (const bank of KNOWN_BANKS) {
    if (lower.includes(bank.keyword.toLowerCase())) {
      return bank.label;
    }
  }
  return undefined;
}

function extractCardLast4(text: string): string | undefined {
  const match = text.match(
    /(?:末四碼|後四碼|卡號\*{2,4}|信用卡\*{0,4})\s*[:：]?\s*(\d{4})/
  );
  return match?.[1];
}

function extractMerchant(text: string): string | null {
  // 1. 先檢查明確欄位標示（如「特約商店：XXX」、「商店名稱：XXX」）
  const labeledMatch = text.match(
    /(?:特約商店|商店名稱|特店名稱|商家名稱|消費商店|商家|商店)\s*[:：]\s*([^\n，。,；;]+)/
  );
  if (labeledMatch?.[1]) {
    const cleaned = labeledMatch[1].trim();
    if (cleaned.length >= 2 && cleaned.length <= 40) {
      return cleaned;
    }
  }

  // 2. 檢查常見品牌關鍵字
  const lower = text.toLowerCase();
  for (const brand of KNOWN_MERCHANTS) {
    if (lower.includes(brand.toLowerCase())) {
      return brand;
    }
  }

  return null;
}

/**
 * 判斷一筆備註是否屬於「通用銀行通知」（尚未含具體商家名稱），
 * 讓時間窗去重引擎在收到更具體商家名（如 Uber Eats）時能自動升級補齊
 */
export function isGenericNote(note: string): boolean {
  const n = note.trim();
  if (!n) return true;
  return (
    n.includes('信用卡消費') ||
    n.includes('刷卡消費') ||
    n.includes('自動記帳') ||
    n === '載具匯入消費'
  );
}

/**
 * 解析台灣銀行刷卡簡訊、Email 通知（含滙豐 <新臺幣 TWD>371元）、外送收據文字
 */
export function parseNotificationText(rawText: string): ParsedNotificationExpense | null {
  const text = rawText.trim();
  if (!text) return null;

  const amount = extractAmount(text);
  if (!amount) return null;

  const createdAt = extractDateTime(text);
  const bankName = extractBankName(text);
  const cardLast4 = extractCardLast4(text);
  const merchant = extractMerchant(text);

  if (merchant) {
    return {
      amount,
      category: classifyExpense(merchant),
      note: merchant,
      createdAt,
      hasExplicitMerchant: true,
      bankName,
      cardLast4,
    };
  }

  const cardSuffix = cardLast4 ? ` (末四碼${cardLast4})` : '';
  const fallbackNote = bankName
    ? `${bankName}信用卡消費${cardSuffix}`
    : `刷卡消費${cardSuffix}`;

  return {
    amount,
    category: 'other',
    note: fallbackNote,
    createdAt,
    hasExplicitMerchant: false,
    bankName,
    cardLast4,
  };
}
