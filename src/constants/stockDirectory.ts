export interface StockDirectoryEntry {
  symbol: string;
  name: string;
  market: 'TW' | 'US';
  currency: 'TWD' | 'USD';
  aliases?: string[];
}

/**
 * 常用台股 ETF、債券 ETF、台灣權值/金融股、美股熱門 ETF 與科技股離線字典
 * 支援「代號 → 名稱」與「名稱／別名 → 代號」即時 0 延遲雙向搜尋
 */
export const STOCK_DIRECTORY: StockDirectoryEntry[] = [
  // 台股熱門市值型 / 高股息 / 主題 ETF
  { symbol: '0050', name: '元大台灣50', market: 'TW', currency: 'TWD', aliases: ['台灣50', '大盤'] },
  { symbol: '006208', name: '富邦台50', market: 'TW', currency: 'TWD', aliases: ['台50', '大盤'] },
  { symbol: '00878', name: '國泰永續高股息', market: 'TW', currency: 'TWD', aliases: ['高股息', '國泰高股息'] },
  { symbol: '0056', name: '元大高股息', market: 'TW', currency: 'TWD', aliases: ['高股息'] },
  { symbol: '00919', name: '群益台灣精選高息', market: 'TW', currency: 'TWD', aliases: ['高股息', '高息'] },
  { symbol: '00929', name: '復華台灣科技優息', market: 'TW', currency: 'TWD', aliases: ['月配', '高股息'] },
  { symbol: '00713', name: '元大台灣高息低波', market: 'TW', currency: 'TWD', aliases: ['高息低波', '高股息'] },
  { symbol: '00915', name: '凱基優選高股息30', market: 'TW', currency: 'TWD', aliases: ['高股息'] },
  { symbol: '00918', name: '大華優利高填息30', market: 'TW', currency: 'TWD', aliases: ['高填息', '高股息'] },
  { symbol: '00922', name: '國泰台灣領袖50', market: 'TW', currency: 'TWD', aliases: ['市值型', '領袖50'] },
  { symbol: '00923', name: '群益台ESG低碳50', market: 'TW', currency: 'TWD', aliases: ['低碳50', '市值型'] },
  { symbol: '00905', name: 'FT臺灣Smart', market: 'TW', currency: 'TWD', aliases: ['市值型'] },
  { symbol: '00692', name: '富邦公司治理', market: 'TW', currency: 'TWD', aliases: ['市值型'] },
  { symbol: '00850', name: '元大臺灣ESG永續', market: 'TW', currency: 'TWD', aliases: ['小0050'] },
  { symbol: '00881', name: '國泰台灣科技龍頭', market: 'TW', currency: 'TWD', aliases: ['台灣5G'] },
  { symbol: '00900', name: '富邦特選高股息30', market: 'TW', currency: 'TWD', aliases: ['高股息'] },
  { symbol: '00939', name: '統一台灣高息動能', market: 'TW', currency: 'TWD', aliases: ['高股息'] },
  { symbol: '00940', name: '元大台灣價值高息', market: 'TW', currency: 'TWD', aliases: ['高股息'] },
  { symbol: '00934', name: '中信成長高股息', market: 'TW', currency: 'TWD', aliases: ['高股息'] },
  { symbol: '00936', name: '台新永續高息中小', market: 'TW', currency: 'TWD', aliases: ['高股息'] },
  { symbol: '00757', name: '統一FANG+', market: 'TW', currency: 'TWD', aliases: ['尖牙股', '美股科技'] },
  { symbol: '00662', name: '富邦NASDAQ', market: 'TW', currency: 'TWD', aliases: ['那斯達克', '納斯達克'] },
  { symbol: '00646', name: '元大S&P500', market: 'TW', currency: 'TWD', aliases: ['標普500', 'SP500'] },
  { symbol: '00830', name: '國泰費城半導體', market: 'TW', currency: 'TWD', aliases: ['費半'] },
  { symbol: '00924', name: '復華S&P500成長', market: 'TW', currency: 'TWD', aliases: ['標普成長'] },
  { symbol: '00941', name: '中信上游半導體', market: 'TW', currency: 'TWD', aliases: ['半導體'] },
  { symbol: '00631L', name: '元大台灣50正2', market: 'TW', currency: 'TWD', aliases: ['正2', '五十正二'] },
  { symbol: '00675L', name: '富邦臺灣加權正2', market: 'TW', currency: 'TWD', aliases: ['正2'] },
  { symbol: '0051', name: '元大中型100', market: 'TW', currency: 'TWD' },
  { symbol: '0052', name: '富邦科技', market: 'TW', currency: 'TWD', aliases: ['小台積'] },

  // 台股熱門債券 ETF（多為上櫃）
  { symbol: '00679B', name: '元大美債20年', market: 'TW', currency: 'TWD', aliases: ['美債'] },
  { symbol: '00687B', name: '國泰20年美債', market: 'TW', currency: 'TWD', aliases: ['美債'] },
  { symbol: '00937B', name: '群益ESG投等債20+', market: 'TW', currency: 'TWD', aliases: ['月配債', '投等債'] },
  { symbol: '00720B', name: '元大投資級公司債', market: 'TW', currency: 'TWD', aliases: ['公司債'] },
  { symbol: '00751B', name: '元大AAA至A公司債', market: 'TW', currency: 'TWD', aliases: ['公司債'] },
  { symbol: '00772B', name: '中信高評級公司債', market: 'TW', currency: 'TWD', aliases: ['公司債'] },
  { symbol: '00933B', name: '國泰10Y+金融債', market: 'TW', currency: 'TWD', aliases: ['金融債'] },
  { symbol: '00719B', name: '元大美債1-3', market: 'TW', currency: 'TWD', aliases: ['短債'] },

  // 台股熱門權值股 / 存股 / 金融股
  { symbol: '2330', name: '台積電', market: 'TW', currency: 'TWD', aliases: ['TSMC', '護國神山'] },
  { symbol: '2317', name: '鴻海', market: 'TW', currency: 'TWD' },
  { symbol: '2454', name: '聯發科', market: 'TW', currency: 'TWD' },
  { symbol: '2308', name: '台達電', market: 'TW', currency: 'TWD' },
  { symbol: '2382', name: '廣達', market: 'TW', currency: 'TWD' },
  { symbol: '2303', name: '聯電', market: 'TW', currency: 'TWD' },
  { symbol: '3231', name: '緯創', market: 'TW', currency: 'TWD' },
  { symbol: '3711', name: '日月光投控', market: 'TW', currency: 'TWD', aliases: ['日月光'] },
  { symbol: '3008', name: '大立光', market: 'TW', currency: 'TWD' },
  { symbol: '2357', name: '華碩', market: 'TW', currency: 'TWD' },
  { symbol: '2345', name: '智邦', market: 'TW', currency: 'TWD' },
  { symbol: '6669', name: '緯穎', market: 'TW', currency: 'TWD' },
  { symbol: '2412', name: '中華電', market: 'TW', currency: 'TWD', aliases: ['中華電信'] },
  { symbol: '3045', name: '台灣大', market: 'TW', currency: 'TWD' },
  { symbol: '4904', name: '遠傳', market: 'TW', currency: 'TWD' },
  { symbol: '2881', name: '富邦金', market: 'TW', currency: 'TWD' },
  { symbol: '2882', name: '國泰金', market: 'TW', currency: 'TWD' },
  { symbol: '2884', name: '玉山金', market: 'TW', currency: 'TWD' },
  { symbol: '2885', name: '元大金', market: 'TW', currency: 'TWD' },
  { symbol: '2886', name: '兆豐金', market: 'TW', currency: 'TWD' },
  { symbol: '2887', name: '台新金', market: 'TW', currency: 'TWD' },
  { symbol: '2890', name: '永豐金', market: 'TW', currency: 'TWD' },
  { symbol: '2891', name: '中信金', market: 'TW', currency: 'TWD' },
  { symbol: '2892', name: '第一金', market: 'TW', currency: 'TWD' },
  { symbol: '5880', name: '合庫金', market: 'TW', currency: 'TWD' },
  { symbol: '2880', name: '華南金', market: 'TW', currency: 'TWD' },
  { symbol: '2883', name: '凱基金', market: 'TW', currency: 'TWD', aliases: ['開發金'] },
  { symbol: '1216', name: '統一', market: 'TW', currency: 'TWD' },
  { symbol: '2912', name: '統一超', market: 'TW', currency: 'TWD', aliases: ['7-11'] },
  { symbol: '2002', name: '中鋼', market: 'TW', currency: 'TWD' },
  { symbol: '2603', name: '長榮', market: 'TW', currency: 'TWD' },
  { symbol: '2609', name: '陽明', market: 'TW', currency: 'TWD' },
  { symbol: '2615', name: '萬海', market: 'TW', currency: 'TWD' },
  { symbol: '2618', name: '長榮航', market: 'TW', currency: 'TWD' },
  { symbol: '1101', name: '台泥', market: 'TW', currency: 'TWD' },
  { symbol: '1301', name: '台塑', market: 'TW', currency: 'TWD' },
  { symbol: '9910', name: '豐泰', market: 'TW', currency: 'TWD' },

  // 美股熱門 ETF 與權值股
  { symbol: 'VOO', name: 'Vanguard 標普500', market: 'US', currency: 'USD', aliases: ['S&P500', 'SP500'] },
  { symbol: 'VTI', name: 'Vanguard 美國全市場', market: 'US', currency: 'USD', aliases: ['美股全市場'] },
  { symbol: 'VT', name: 'Vanguard 全世界股票', market: 'US', currency: 'USD', aliases: ['全球股市'] },
  { symbol: 'QQQ', name: 'Invesco 納斯達克100', market: 'US', currency: 'USD', aliases: ['那斯達克', 'NASDAQ'] },
  { symbol: 'QQQM', name: 'Invesco 納斯達克100迷你', market: 'US', currency: 'USD', aliases: ['那斯達克'] },
  { symbol: 'SPY', name: 'SPDR 標普500', market: 'US', currency: 'USD', aliases: ['S&P500'] },
  { symbol: 'IVV', name: 'iShares 標普500', market: 'US', currency: 'USD', aliases: ['S&P500'] },
  { symbol: 'SCHD', name: 'Schwab 美國股息ETF', market: 'US', currency: 'USD', aliases: ['美股高股息'] },
  { symbol: 'SGOV', name: 'iShares 0-3月美國公債', market: 'US', currency: 'USD', aliases: ['美元短債'] },
  { symbol: 'TLT', name: 'iShares 20年美國公債', market: 'US', currency: 'USD', aliases: ['美債'] },
  { symbol: 'BND', name: 'Vanguard 美國總體債券', market: 'US', currency: 'USD' },
  { symbol: 'VWRA', name: 'Vanguard 全球股票(英股)', market: 'US', currency: 'USD', aliases: ['英股全球'] },
  { symbol: 'NVDA', name: '輝達 NVIDIA', market: 'US', currency: 'USD', aliases: ['輝達', 'NVIDIA'] },
  { symbol: 'AAPL', name: '蘋果 Apple', market: 'US', currency: 'USD', aliases: ['蘋果', 'Apple'] },
  { symbol: 'MSFT', name: '微軟 Microsoft', market: 'US', currency: 'USD', aliases: ['微軟'] },
  { symbol: 'GOOGL', name: 'Alphabet (Google)', market: 'US', currency: 'USD', aliases: ['谷歌', 'Google'] },
  { symbol: 'AMZN', name: '亞馬遜 Amazon', market: 'US', currency: 'USD', aliases: ['亞馬遜'] },
  { symbol: 'META', name: 'Meta (Facebook)', market: 'US', currency: 'USD', aliases: ['臉書'] },
  { symbol: 'TSLA', name: '特斯拉 Tesla', market: 'US', currency: 'USD', aliases: ['特斯拉'] },
  { symbol: 'TSM', name: '台積電 ADR', market: 'US', currency: 'USD', aliases: ['台積電ADR'] },
  { symbol: 'AVGO', name: '博通 Broadcom', market: 'US', currency: 'USD', aliases: ['博通'] },
  { symbol: 'BRK-B', name: '波克夏海瑟威 B', market: 'US', currency: 'USD', aliases: ['巴菲特', '波克夏'] },
];

const LOCAL_SYMBOL_MAP = new Map<string, StockDirectoryEntry>(
  STOCK_DIRECTORY.map((item) => [item.symbol.toUpperCase(), item])
);

export function findLocalStockBySymbol(
  symbol: string
): StockDirectoryEntry | undefined {
  return LOCAL_SYMBOL_MAP.get(symbol.trim().toUpperCase());
}

export function isLikelyTwSymbol(symbol: string): boolean {
  return /^[0-9]{4,6}[A-Za-z]{0,2}$/.test(symbol.trim());
}

/**
 * 雙向離線快速搜尋：輸入代號（如 0062、2330、VOO）或中文/別名（如 富邦、台積、高股息、標普）
 */
export function searchLocalStocks(
  query: string,
  limit = 8
): StockDirectoryEntry[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];

  const scored: Array<{ entry: StockDirectoryEntry; score: number }> = [];
  for (const entry of STOCK_DIRECTORY) {
    const sym = entry.symbol.toLowerCase();
    const name = entry.name.toLowerCase();
    const aliases = (entry.aliases ?? []).map((a) => a.toLowerCase());

    let score = 0;
    if (sym === q) score = 100;
    else if (sym.startsWith(q)) score = 85;
    else if (name === q) score = 95;
    else if (name.startsWith(q)) score = 75;
    else if (sym.includes(q)) score = 60;
    else if (name.includes(q)) score = 55;
    else if (aliases.some((a) => a.includes(q))) score = 45;

    if (score > 0) {
      scored.push({ entry, score });
    }
  }

  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((s) => s.entry);
}
