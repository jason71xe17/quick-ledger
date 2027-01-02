import {
  StockDirectoryEntry,
  findLocalStockBySymbol,
  searchLocalStocks,
} from '../constants/stockDirectory';
import { SUPABASE_URL } from '../lib/supabase';
import { DcaBuyMode } from '../types';

export interface StockQuote {
  symbol: string;
  name: string;
  price: number;
  previousClose: number | null;
  change: number | null;
  changePercent: number | null;
  currency: string;
  market: 'TW' | 'US';
  source: string;
  updatedAt: string;
}

export interface StockSearchSuggestion {
  symbol: string;
  name: string;
  market: 'TW' | 'US';
  currency: string;
  price?: number;
}

const QUOTE_CACHE_TTL_MS = 60 * 1000;
const quoteCache = new Map<string, { quote: StockQuote; cachedAt: number }>();

function getStockQuoteEndpoint(): string {
  return `${SUPABASE_URL}/functions/v1/stock-quote`;
}

/**
 * 批次查詢多檔股票最新報價（內建 60 秒快取；優先顯示台股正式中文名）
 */
export async function fetchStockQuotes(
  rawSymbols: string[],
  options?: { forceRefresh?: boolean }
): Promise<Map<string, StockQuote>> {
  const symbols = Array.from(
    new Set(
      rawSymbols
        .map((s) => s.trim().toUpperCase())
        .filter((s) => s.length > 0 && s.length <= 16)
    )
  );
  const result = new Map<string, StockQuote>();
  if (symbols.length === 0) return result;

  const now = Date.now();
  const toFetch: string[] = [];

  for (const sym of symbols) {
    const cached = quoteCache.get(sym);
    if (
      !options?.forceRefresh &&
      cached &&
      now - cached.cachedAt < QUOTE_CACHE_TTL_MS
    ) {
      result.set(sym, cached.quote);
    } else {
      toFetch.push(sym);
    }
  }

  if (toFetch.length === 0) return result;

  try {
    const url = `${getStockQuoteEndpoint()}?symbols=${encodeURIComponent(
      toFetch.join(',')
    )}`;
    const resp = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
    if (!resp.ok) return result;
    const json = await resp.json();
    const quotes: StockQuote[] = Array.isArray(json?.quotes) ? json.quotes : [];

    for (const q of quotes) {
      const cleanSym = String(q.symbol || '').trim().toUpperCase();
      if (!cleanSym || !Number.isFinite(q.price) || q.price <= 0) continue;
      const localHit = findLocalStockBySymbol(cleanSym);
      // 若遠端回傳英文或代碼本身，優先補上易讀中文名稱
      const preferredName =
        q.market === 'TW' && q.source === 'TWSE' && q.name && q.name !== cleanSym
          ? q.name
          : localHit?.name || q.name || cleanSym;
      const normalized: StockQuote = {
        ...q,
        symbol: cleanSym,
        name: preferredName,
      };
      quoteCache.set(cleanSym, { quote: normalized, cachedAt: now });
      result.set(cleanSym, normalized);
    }
  } catch (err) {
    console.warn('fetchStockQuotes failed:', err);
  }

  return result;
}

export async function fetchSingleStockQuote(
  symbol: string,
  options?: { forceRefresh?: boolean }
): Promise<StockQuote | null> {
  const clean = symbol.trim().toUpperCase();
  if (!clean) return null;
  const map = await fetchStockQuotes([clean], options);
  return map.get(clean) ?? null;
}

/**
 * 雙向線上補查：先合併本機字典，再補充雲端全市場搜尋結果（上市/上櫃/美股）
 */
export async function searchStocksHybrid(
  query: string
): Promise<StockSearchSuggestion[]> {
  const q = query.trim();
  if (!q) return [];

  const localEntries: StockDirectoryEntry[] = searchLocalStocks(q, 8);
  const merged: StockSearchSuggestion[] = localEntries.map((e) => ({
    symbol: e.symbol,
    name: e.name,
    market: e.market,
    currency: e.currency,
  }));
  const seen = new Set(merged.map((m) => m.symbol.toUpperCase()));

  try {
    const url = `${getStockQuoteEndpoint()}?q=${encodeURIComponent(q)}`;
    const resp = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
    if (resp.ok) {
      const json = await resp.json();
      const online: StockSearchSuggestion[] = Array.isArray(json?.results)
        ? json.results
        : [];
      for (const item of online) {
        const cleanSym = String(item.symbol || '').trim().toUpperCase();
        if (!cleanSym || seen.has(cleanSym)) continue;
        seen.add(cleanSym);
        merged.push({
          symbol: cleanSym,
          name: item.name || cleanSym,
          market: item.market === 'US' ? 'US' : 'TW',
          currency: item.currency || (item.market === 'US' ? 'USD' : 'TWD'),
          price: item.price,
        });
        if (merged.length >= 10) break;
      }
    }
  } catch (err) {
    console.warn('searchStocksHybrid failed:', err);
  }

  return merged;
}

export interface DcaPurchasePreview {
  shares: number;
  stockCost: number;
  fee: number;
  totalOutflow: number;
  unspent: number;
  insufficient: boolean;
}

/**
 * 計算定期定額單次實際扣款金額與買進股數
 * - whole_shares（台股整股）：向下取整股，不超扣，餘額留交割戶
 * - exact_amount（美股小數股／足額扣款）：足額扣款，依市價估算股數
 */
export function calculateDcaPurchase(params: {
  budgetAmount: number;
  unitPrice: number;
  fee: number;
  mode: DcaBuyMode;
}): DcaPurchasePreview {
  const budget = Math.max(0, Number(params.budgetAmount) || 0);
  const price = Math.max(0, Number(params.unitPrice) || 0);
  const fee = Math.max(0, Math.round(Number(params.fee) || 0));

  if (params.mode === 'whole_shares' && price > 0) {
    const shares = Math.floor(budget / price);
    if (shares <= 0) {
      return {
        shares: 0,
        stockCost: 0,
        fee: 0,
        totalOutflow: 0,
        unspent: Math.round(budget),
        insufficient: true,
      };
    }
    const stockCost = Math.round(shares * price);
    const totalOutflow = stockCost + fee;
    const unspent = Math.max(0, Math.round(budget - stockCost));
    return {
      shares,
      stockCost,
      fee,
      totalOutflow,
      unspent,
      insufficient: false,
    };
  }

  // exact_amount 或尚無市價時以設定金額足額計入
  const shares =
    price > 0 ? Math.round((budget / price) * 10000) / 10000 : 0;
  const stockCost = Math.round(budget);
  return {
    shares,
    stockCost,
    fee,
    totalOutflow: stockCost + fee,
    unspent: 0,
    insufficient: false,
  };
}
