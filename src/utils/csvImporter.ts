import { classifyExpense } from './classifier';
import { getLocalDateString } from './date';

export interface ParsedCsvTransaction {
  amount: number;
  category: string;
  note: string;
  createdAt: string; // YYYY-MM-DDTHH:mm:ss
  externalId: string; // 用於 SQL UNIQUE 自動去重
}

export interface CsvParseSummary {
  records: ParsedCsvTransaction[];
  skippedRows: number;
}

/**
 * 解析標準 RFC4180 CSV（支援引號內逗號、雙引號跳脫與 BOM）
 */
function parseCsvMatrix(rawText: string): string[][] {
  const text = rawText.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        row.push(cell.trim());
        cell = '';
      } else if (ch === '\r' && next === '\n') {
        row.push(cell.trim());
        if (row.some((v) => v.length > 0)) rows.push(row);
        row = [];
        cell = '';
        i++;
      } else if (ch === '\n' || ch === '\r') {
        row.push(cell.trim());
        if (row.some((v) => v.length > 0)) rows.push(row);
        row = [];
        cell = '';
      } else {
        cell += ch;
      }
    }
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell.trim());
    if (row.some((v) => v.length > 0)) rows.push(row);
  }

  return rows;
}

/**
 * 解析日期：支援西元年 (2026/12/26, 2026-12-26, 20261226)
 * 與台灣財政部常見民國年 (115/12/26, 115-12-26, 1151226)
 */
function normalizeDateToIso(rawDate: string): string | null {
  const cleaned = rawDate.trim();
  if (!cleaned) return null;

  // 提取時間（若有 HH:mm 或 HH:mm:ss）
  const timeMatch = cleaned.match(/(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  const hh = timeMatch ? timeMatch[1].padStart(2, '0') : '12';
  const mm = timeMatch ? timeMatch[2].padStart(2, '0') : '00';
  const ss = timeMatch && timeMatch[3] ? timeMatch[3].padStart(2, '0') : '00';

  // 格式 1: YYYY/MM/DD or YYY/MM/DD (斜線或破折號)
  const sepMatch = cleaned.match(/^(\d{2,4})[\/\-年.](\d{1,2})[\/\-月.](\d{1,2})/);
  if (sepMatch) {
    let year = Number(sepMatch[1]);
    const month = Number(sepMatch[2]);
    const day = Number(sepMatch[3]);
    if (year < 1911) year += 1911; // 民國年轉西元年
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}T${hh}:${mm}:${ss}`;
    }
  }

  // 格式 2: 8 碼 YYYYMMDD 或 7 碼 民國 YYYMMDD
  const compactMatch = cleaned.match(/^(\d{7,8})$/);
  if (compactMatch) {
    const digits = compactMatch[1];
    let year: number;
    let month: number;
    let day: number;
    if (digits.length === 8) {
      year = Number(digits.slice(0, 4));
      month = Number(digits.slice(4, 6));
      day = Number(digits.slice(6, 8));
    } else {
      year = Number(digits.slice(0, 3)) + 1911;
      month = Number(digits.slice(3, 5));
      day = Number(digits.slice(5, 7));
    }
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}T${hh}:${mm}:${ss}`;
    }
  }

  return null;
}

function parseAmount(raw: string): number | null {
  if (!raw) return null;
  const cleaned = raw.replace(/[NT$＄,\s元]/gi, '');
  const val = Number(cleaned);
  if (!Number.isFinite(val) || val <= 0) return null;
  return Math.round(val);
}

function findColumnIndex(headers: string[], candidates: string[]): number {
  const lowerHeaders = headers.map((h) => h.toLowerCase().replace(/\s+/g, ''));
  for (const cand of candidates) {
    const idx = lowerHeaders.findIndex((h) => h.includes(cand.toLowerCase()));
    if (idx !== -1) return idx;
  }
  return -1;
}

/**
 * 將財政部載具 / 發票 App / 通用記帳 CSV 轉為標準 Transaction 清單
 */
export function parseCarrierCsv(rawText: string): CsvParseSummary {
  const matrix = parseCsvMatrix(rawText);
  if (matrix.length < 2) {
    return { records: [], skippedRows: matrix.length };
  }

  // 自動尋找表頭行（部分財政部匯出檔前 1~2 行可能是標題或說明）
  let headerRowIdx = 0;
  for (let i = 0; i < Math.min(matrix.length, 5); i++) {
    const rowJoined = matrix[i].join(' ').toLowerCase();
    if (
      rowJoined.includes('發票') ||
      rowJoined.includes('金額') ||
      rowJoined.includes('總計') ||
      rowJoined.includes('amount') ||
      rowJoined.includes('date')
    ) {
      headerRowIdx = i;
      break;
    }
  }

  const headers = matrix[headerRowIdx];
  const dateIdx = findColumnIndex(headers, ['發票日期', '消費日期', '交易日期', '日期', 'date', 'time']);
  const amountIdx = findColumnIndex(headers, ['總計', '發票金額', '消費金額', '金額', 'amount', 'total']);
  const merchantIdx = findColumnIndex(headers, ['商店名稱', '賣方名稱', '商家', '商店', '賣方', 'merchant', 'store']);
  const itemIdx = findColumnIndex(headers, ['品名', '商品名稱', '明細', '備註', 'note', 'description', 'item']);
  const invoiceIdx = findColumnIndex(headers, ['發票號碼', '號碼', 'invoice']);
  const statusIdx = findColumnIndex(headers, ['發票狀態', '狀態', 'status']);

  const records: ParsedCsvTransaction[] = [];
  let skippedRows = 0;

  for (let r = headerRowIdx + 1; r < matrix.length; r++) {
    const cols = matrix[r];
    if (!cols || cols.length === 0) continue;

    // 略過作廢或退貨發票
    if (statusIdx !== -1) {
      const status = (cols[statusIdx] ?? '').trim();
      if (status.includes('作廢') || status.includes('退貨')) {
        skippedRows++;
        continue;
      }
    }

    const amount = amountIdx !== -1 ? parseAmount(cols[amountIdx] ?? '') : null;
    if (!amount) {
      skippedRows++;
      continue;
    }

    const rawDate = dateIdx !== -1 ? cols[dateIdx] ?? '' : '';
    const createdAt =
      normalizeDateToIso(rawDate) ?? `${getLocalDateString()}T12:00:00`;

    const merchant = merchantIdx !== -1 ? (cols[merchantIdx] ?? '').trim() : '';
    const item = itemIdx !== -1 ? (cols[itemIdx] ?? '').trim() : '';
    const invoiceNo = invoiceIdx !== -1 ? (cols[invoiceIdx] ?? '').trim().toUpperCase() : '';

    const noteParts = [merchant, item].filter(Boolean);
    const note = noteParts.length > 0 ? noteParts.join(' - ') : '載具匯入消費';

    const category = classifyExpense(`${merchant} ${item}`);

    // 優先使用發票號碼作為唯一鍵；若無發票號碼則以 日期+金額+備註 組合防重複
    const externalId = invoiceNo
      ? `inv:${invoiceNo}`
      : `csv:${createdAt.slice(0, 10)}|${amount}|${note}`;

    records.push({
      amount,
      category,
      note,
      createdAt,
      externalId,
    });
  }

  return { records, skippedRows };
}

/**
 * 產生一份符合台灣財政部載具格式（含民國年與發票號碼）的範例 CSV 供體驗測試
 */
export function buildSampleCarrierCsv(): string {
  const now = new Date();
  const rocDate = (daysAgo: number) => {
    const d = new Date(now);
    d.setDate(d.getDate() - daysAgo);
    const rocYear = d.getFullYear() - 1911;
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    return `${rocYear}/${mm}/${dd}`;
  };

  return [
    '載具名稱,發票日期,發票號碼,商店名稱,發票狀態,總計,品名',
    `手機條碼,${rocDate(0)},AB12345601,統一超商股份有限公司,開立,135,御飯糰與拿鐵`,
    `手機條碼,${rocDate(0)},AB12345602,悠旅生活事業(星巴克),開立,155,特大冰那堤`,
    `手機條碼,${rocDate(1)},AB12345603,台灣中油股份有限公司,開立,920,95無鉛汽油`,
    `手機條碼,${rocDate(1)},AB12345604,全聯實業股份有限公司,開立,468,鮮奶與日常補給`,
    `手機條碼,${rocDate(2)},AB12345605,威秀影城股份有限公司,開立,360,電影票`,
    `手機條碼,${rocDate(2)},AB12345606,測試作廢發票,作廢,999,應自動略過`,
  ].join('\n');
}
