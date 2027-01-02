import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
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
import { DCA_PRESETS } from '../constants/categories';
import {
  findLocalStockBySymbol,
  isLikelyTwSymbol,
  searchLocalStocks,
} from '../constants/stockDirectory';
import {
  addDcaPlan,
  countDeductDaysPerMonth,
  deleteDcaPlan,
  getAllDcaPlans,
  logDcaExecution,
  setDcaPlanStatus,
  toggleDcaPlanActive,
  updateDcaPlan,
  updateDcaPlanPrice,
} from '../db/database';
import { Colors, Shadows, formatCurrency } from '../theme';
import { DcaBuyMode, DcaPlan } from '../types';
import {
  StockQuote,
  StockSearchSuggestion,
  calculateDcaPurchase,
  fetchSingleStockQuote,
  fetchStockQuotes,
  searchStocksHybrid,
} from '../utils/stockQuote';

interface DcaSectionProps {
  dataVersion: number;
  onDataChanged: () => void;
}

const DEDUCT_DAY_PRESETS = [
  { label: '每月1次 (6號)', val: '6' },
  { label: '每月2次 (6,16號)', val: '6,16' },
  { label: '每月3次 (6,16,26號)', val: '6,16,26' },
];

function formatPriceText(price: number, currency = 'TWD'): string {
  if (!price || price <= 0) return '--';
  const prefix = currency === 'USD' ? 'US$' : 'NT$';
  return `${prefix}${price.toLocaleString('en-US', {
    minimumFractionDigits: price < 100 ? 2 : 0,
    maximumFractionDigits: 2,
  })}`;
}

function formatSharesText(shares: number): string {
  if (!Number.isFinite(shares) || shares <= 0) return '0';
  if (Number.isInteger(shares)) return shares.toLocaleString('en-US');
  return (Math.round(shares * 10000) / 10000).toLocaleString('en-US');
}

export const DcaSection: React.FC<DcaSectionProps> = ({
  dataVersion,
  onDataChanged,
}) => {
  const [plans, setPlans] = useState<DcaPlan[]>([]);
  const [quotesMap, setQuotesMap] = useState<Record<string, StockQuote>>({});
  const [refreshingQuotes, setRefreshingQuotes] = useState(false);

  // Add / Edit modal states
  const [modalVisible, setModalVisible] = useState(false);
  const [editingPlan, setEditingPlan] = useState<DcaPlan | null>(null);
  const [showStopped, setShowStopped] = useState(false);

  const [symbol, setSymbol] = useState('');
  const [name, setName] = useState('');
  const [broker, setBroker] = useState('');
  const [amountText, setAmountText] = useState('5000');
  const [feeText, setFeeText] = useState('1');
  const [deductDays, setDeductDays] = useState('6');
  const [buyMode, setBuyMode] = useState<DcaBuyMode>('whole_shares');
  const [totalSharesText, setTotalSharesText] = useState('0');
  const [totalInvestedText, setTotalInvestedText] = useState('0');
  const [investedCountText, setInvestedCountText] = useState('0');
  const [note, setNote] = useState('');

  // Form lookup states
  const [suggestions, setSuggestions] = useState<StockSearchSuggestion[]>([]);
  const [searchingOnline, setSearchingOnline] = useState(false);
  const [formQuote, setFormQuote] = useState<StockQuote | null>(null);
  const [fetchingFormQuote, setFetchingFormQuote] = useState(false);
  const searchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Execution Confirmation Modal states
  const [execPlan, setExecPlan] = useState<DcaPlan | null>(null);
  const [execMode, setExecMode] = useState<DcaBuyMode>('whole_shares');
  const [execPriceText, setExecPriceText] = useState('');
  const [execSharesText, setExecSharesText] = useState('');
  const [execCostText, setExecCostText] = useState('');
  const [execFeeText, setExecFeeText] = useState('1');
  const [execLoadingPrice, setExecLoadingPrice] = useState(false);
  const [execSubmitting, setExecSubmitting] = useState(false);

  const refreshQuotesForPlans = useCallback(
    async (planList: DcaPlan[], forceRefresh = false) => {
      const symbols = Array.from(
        new Set(
          planList
            .map((p) => p.symbol.trim().toUpperCase())
            .filter((s) => s.length > 0)
        )
      );
      if (symbols.length === 0) return;

      setRefreshingQuotes(true);
      try {
        const fetched = await fetchStockQuotes(symbols, { forceRefresh });
        if (fetched.size > 0) {
          const nextObj: Record<string, StockQuote> = {};
          fetched.forEach((val, key) => {
            nextObj[key] = val;
          });
          setQuotesMap((prev) => ({ ...prev, ...nextObj }));

          // 將最新市價靜默寫回資料庫，離線開啟時也能看到上次更新價
          for (const plan of planList) {
            const q = fetched.get(plan.symbol.trim().toUpperCase());
            if (q && q.price > 0) {
              if (
                Math.abs((plan.last_price || 0) - q.price) > 0.001 ||
                !plan.last_price_updated_at
              ) {
                await updateDcaPlanPrice(plan.id, {
                  last_price: q.price,
                  last_price_currency: q.currency,
                  last_price_updated_at: q.updatedAt,
                });
              }
            }
          }
        }
      } finally {
        setRefreshingQuotes(false);
      }
    },
    []
  );

  const loadData = useCallback(async () => {
    const rows = await getAllDcaPlans();
    setPlans(rows);
    if (rows.length > 0) {
      refreshQuotesForPlans(rows, false);
    }
  }, [refreshQuotesForPlans]);

  useEffect(() => {
    loadData();
  }, [loadData, dataVersion]);

  useEffect(() => {
    return () => {
      if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
    };
  }, []);

  const getEffectivePriceInfo = useCallback(
    (plan: DcaPlan): {
      price: number;
      currency: string;
      changePercent: number | null;
      isLive: boolean;
    } => {
      const live = quotesMap[plan.symbol.trim().toUpperCase()];
      if (live && live.price > 0) {
        return {
          price: live.price,
          currency: live.currency,
          changePercent: live.changePercent,
          isLive: true,
        };
      }
      const fallbackCurrency =
        plan.last_price_currency ||
        (isLikelyTwSymbol(plan.symbol) ? 'TWD' : 'USD');
      return {
        price: plan.last_price || 0,
        currency: fallbackCurrency,
        changePercent: null,
        isLive: false,
      };
    },
    [quotesMap]
  );

  const { ongoingPlans, stoppedPlans } = useMemo(() => {
    const ongoing: DcaPlan[] = [];
    const stopped: DcaPlan[] = [];
    for (const p of plans) {
      if (p.status === 'stopped') stopped.push(p);
      else ongoing.push(p);
    }
    return { ongoingPlans: ongoing, stoppedPlans: stopped };
  }, [plans]);

  const summary = useMemo(() => {
    const active = ongoingPlans.filter(
      (p) => p.is_active === 1 && p.status === 'active'
    );
    const monthlyTotal = active.reduce(
      (acc, p) => acc + p.amount * countDeductDaysPerMonth(p.deduct_days),
      0
    );
    const cumulativeTotal = plans.reduce((acc, p) => acc + p.total_invested, 0);

    // 計算有填持股數且為台幣報價之估算總市值與損益
    let twMarketValue = 0;
    let twCostBasis = 0;
    let hasHoldingsValue = false;
    for (const p of plans) {
      const info = getEffectivePriceInfo(p);
      if (p.total_shares > 0 && info.price > 0 && info.currency === 'TWD') {
        twMarketValue += Math.round(p.total_shares * info.price);
        twCostBasis += p.total_invested;
        hasHoldingsValue = true;
      }
    }
    const twUnrealizedPnl = twMarketValue - twCostBasis;
    const twReturnPct =
      twCostBasis > 0 ? (twUnrealizedPnl / twCostBasis) * 100 : 0;

    return {
      activeCount: active.length,
      monthlyTotal,
      yearlyTotal: monthlyTotal * 12,
      cumulativeTotal,
      hasHoldingsValue,
      twMarketValue,
      twUnrealizedPnl,
      twReturnPct,
    };
  }, [plans, ongoingPlans, getEffectivePriceInfo]);

  const lookupQuoteForForm = useCallback(async (sym: string, autoFillName = true) => {
    const clean = sym.trim().toUpperCase();
    if (!clean) return;
    setFetchingFormQuote(true);
    try {
      const q = await fetchSingleStockQuote(clean, { forceRefresh: false });
      if (q) {
        setFormQuote(q);
        setQuotesMap((prev) => ({ ...prev, [q.symbol]: q }));
        if (autoFillName && q.name && q.name !== clean) {
          setName((prev) => (prev.trim() ? prev : q.name));
        }
        if (q.currency === 'USD') {
          setBuyMode('exact_amount');
        }
      }
    } finally {
      setFetchingFormQuote(false);
    }
  }, []);

  const triggerBidirectionalSearch = useCallback((query: string) => {
    if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
    const trimmed = query.trim();
    if (!trimmed) {
      setSuggestions([]);
      setSearchingOnline(false);
      return;
    }

    // 1. 立即顯示離線熱門字典比對結果（0 延遲）
    const local = searchLocalStocks(trimmed, 6).map((e) => ({
      symbol: e.symbol,
      name: e.name,
      market: e.market,
      currency: e.currency,
    }));
    setSuggestions(local);

    // 2. 延遲 380ms 補查全市場線上資料（支援冷門台股與美股）
    if (trimmed.length >= 2) {
      setSearchingOnline(true);
      searchTimerRef.current = setTimeout(async () => {
        try {
          const merged = await searchStocksHybrid(trimmed);
          setSuggestions(merged);
        } finally {
          setSearchingOnline(false);
        }
      }, 380);
    } else {
      setSearchingOnline(false);
    }
  }, []);

  const handleSymbolInputChange = (val: string) => {
    const upper = val.toUpperCase();
    setSymbol(upper);
    setFormQuote(null);
    const localExact = findLocalStockBySymbol(upper);
    if (localExact) {
      setName(localExact.name);
      setBuyMode(localExact.market === 'TW' ? 'whole_shares' : 'exact_amount');
      setSuggestions([]);
      lookupQuoteForForm(localExact.symbol, false);
      return;
    }
    triggerBidirectionalSearch(upper);
  };

  const handleNameInputChange = (val: string) => {
    setName(val);
    triggerBidirectionalSearch(val);
  };

  const handleSelectSuggestion = (item: StockSearchSuggestion) => {
    Haptics.selectionAsync();
    setSymbol(item.symbol);
    setName(item.name);
    setBuyMode(item.market === 'TW' ? 'whole_shares' : 'exact_amount');
    setSuggestions([]);
    setSearchingOnline(false);
    if (item.price && item.price > 0) {
      setFormQuote({
        symbol: item.symbol,
        name: item.name,
        price: item.price,
        previousClose: null,
        change: null,
        changePercent: null,
        currency: item.currency,
        market: item.market,
        source: 'TWSE',
        updatedAt: new Date().toISOString(),
      });
    }
    lookupQuoteForForm(item.symbol, false);
  };

  const handleManualLookup = async () => {
    const query = symbol.trim() || name.trim();
    if (!query) {
      Alert.alert('請先輸入代號或名稱', '例：輸入 006208、2330、台積電 或 VOO');
      return;
    }
    Haptics.selectionAsync();
    setFetchingFormQuote(true);
    try {
      if (symbol.trim()) {
        const q = await fetchSingleStockQuote(symbol.trim(), { forceRefresh: true });
        if (q) {
          setFormQuote(q);
          setQuotesMap((prev) => ({ ...prev, [q.symbol]: q }));
          setSymbol(q.symbol);
          if (q.name) setName(q.name);
          setBuyMode(q.market === 'TW' ? 'whole_shares' : 'exact_amount');
          setSuggestions([]);
          return;
        }
      }
      const list = await searchStocksHybrid(query);
      if (list.length === 1) {
        handleSelectSuggestion(list[0]);
      } else if (list.length > 1) {
        setSuggestions(list);
      } else {
        Alert.alert('查無此標的', `找不到「${query}」，請確認代號或名稱是否正確。`);
      }
    } finally {
      setFetchingFormQuote(false);
    }
  };

  const openAddModal = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setEditingPlan(null);
    setSymbol('');
    setName('');
    setBroker('');
    setAmountText('5000');
    setFeeText('1');
    setDeductDays('6');
    setBuyMode('whole_shares');
    setTotalSharesText('0');
    setTotalInvestedText('0');
    setInvestedCountText('0');
    setNote('');
    setSuggestions([]);
    setFormQuote(null);
    setModalVisible(true);
  };

  const openEditModal = (plan: DcaPlan) => {
    Haptics.selectionAsync();
    setEditingPlan(plan);
    setSymbol(plan.symbol);
    setName(plan.name);
    setBroker(plan.broker);
    setAmountText(String(Math.round(plan.amount)));
    setFeeText(String(Math.round(plan.fee)));
    setDeductDays(plan.deduct_days);
    setBuyMode(plan.buy_mode ?? (isLikelyTwSymbol(plan.symbol) ? 'whole_shares' : 'exact_amount'));
    setTotalSharesText(String(plan.total_shares ?? 0));
    setTotalInvestedText(String(Math.round(plan.total_invested)));
    setInvestedCountText(String(plan.invested_count));
    setNote(plan.note);
    setSuggestions([]);

    const cached = quotesMap[plan.symbol.trim().toUpperCase()];
    setFormQuote(cached ?? null);
    setModalVisible(true);
    if (!cached && plan.symbol.trim()) {
      lookupQuoteForForm(plan.symbol, false);
    }
  };

  const applyPreset = (preset: (typeof DCA_PRESETS)[number]) => {
    Haptics.selectionAsync();
    setSymbol(preset.symbol);
    setName(preset.name);
    setAmountText(String(preset.amount));
    setDeductDays(preset.deduct_days);
    setBuyMode(isLikelyTwSymbol(preset.symbol) ? 'whole_shares' : 'exact_amount');
    setSuggestions([]);
    lookupQuoteForForm(preset.symbol, false);
  };

  const handleSave = async () => {
    if (!symbol.trim() && !name.trim()) {
      Alert.alert('請輸入標的代號或名稱', '例：006208、0050、VOO');
      return;
    }
    const amount = Math.round(Number(amountText));
    const fee = Math.max(0, Math.round(Number(feeText) || 0));
    const totalShares = Math.max(0, Number(totalSharesText) || 0);
    const totalInvested = Math.max(0, Math.round(Number(totalInvestedText) || 0));
    const investedCount = Math.max(0, Math.round(Number(investedCountText) || 0));

    if (!Number.isFinite(amount) || amount <= 0) {
      Alert.alert('請輸入每次扣款上限金額', '金額需大於 0');
      return;
    }

    const cleanSym = (symbol.trim() || name.trim()).toUpperCase();
    const resolvedPrice =
      formQuote?.price ??
      quotesMap[cleanSym]?.price ??
      editingPlan?.last_price ??
      0;
    const resolvedCurrency =
      formQuote?.currency ??
      quotesMap[cleanSym]?.currency ??
      editingPlan?.last_price_currency ??
      (isLikelyTwSymbol(cleanSym) ? 'TWD' : 'USD');
    const resolvedUpdatedAt =
      formQuote?.updatedAt ??
      quotesMap[cleanSym]?.updatedAt ??
      editingPlan?.last_price_updated_at ??
      '';

    try {
      if (editingPlan) {
        await updateDcaPlan(editingPlan.id, {
          symbol: cleanSym,
          name: name.trim() || cleanSym,
          broker,
          amount,
          fee,
          deduct_days: deductDays.trim() || '6',
          buy_mode: buyMode,
          total_shares: totalShares,
          last_price: resolvedPrice,
          last_price_currency: resolvedCurrency,
          last_price_updated_at: resolvedUpdatedAt,
          total_invested: totalInvested,
          invested_count: investedCount,
          note,
        });
      } else {
        await addDcaPlan({
          symbol: cleanSym,
          name: name.trim() || cleanSym,
          broker,
          amount,
          fee,
          deduct_days: deductDays.trim() || '6',
          buy_mode: buyMode,
          total_shares: totalShares,
          last_price: resolvedPrice,
          last_price_currency: resolvedCurrency,
          last_price_updated_at: resolvedUpdatedAt,
          total_invested: totalInvested,
          invested_count: investedCount,
          note,
        });
      }
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setModalVisible(false);
      onDataChanged();
    } catch (err) {
      Alert.alert('儲存失敗', String(err));
    }
  };

  // 開啟「確認本次扣款」彈窗：自動抓最新市價並算出整股實際扣款額與餘額
  const openExecutionModal = async (plan: DcaPlan) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    const mode: DcaBuyMode =
      plan.buy_mode ?? (isLikelyTwSymbol(plan.symbol) ? 'whole_shares' : 'exact_amount');
    const info = getEffectivePriceInfo(plan);
    const initPrice = info.price;

    setExecPlan(plan);
    setExecMode(mode);
    setExecFeeText(String(Math.round(plan.fee)));
    setExecPriceText(initPrice > 0 ? String(initPrice) : '');

    if (initPrice > 0 && info.currency === 'TWD') {
      const calc = calculateDcaPurchase({
        budgetAmount: plan.amount,
        unitPrice: initPrice,
        fee: plan.fee,
        mode,
      });
      setExecSharesText(String(calc.shares));
      setExecCostText(String(calc.stockCost));
    } else {
      setExecSharesText('0');
      setExecCostText(String(Math.round(plan.amount)));
    }

    // 背景即刻抓取最新報價並刷新（讓當天扣款價最新）
    setExecLoadingPrice(true);
    try {
      const latest = await fetchSingleStockQuote(plan.symbol, { forceRefresh: true });
      if (latest && latest.price > 0) {
        setQuotesMap((prev) => ({ ...prev, [latest.symbol]: latest }));
        setExecPriceText(String(latest.price));
        if (latest.currency === 'TWD') {
          const calc = calculateDcaPurchase({
            budgetAmount: plan.amount,
            unitPrice: latest.price,
            fee: plan.fee,
            mode,
          });
          setExecSharesText(String(calc.shares));
          setExecCostText(String(calc.stockCost));
        }
      }
    } finally {
      setExecLoadingPrice(false);
    }
  };

  const recalcExecFromPrice = (
    priceStr: string,
    modeOverride?: DcaBuyMode
  ) => {
    if (!execPlan) return;
    const modeToUse = modeOverride ?? execMode;
    const price = Number(priceStr) || 0;
    const fee = Math.max(0, Math.round(Number(execFeeText) || 0));
    const info = getEffectivePriceInfo(execPlan);

    if (price > 0 && info.currency === 'TWD') {
      const calc = calculateDcaPurchase({
        budgetAmount: execPlan.amount,
        unitPrice: price,
        fee,
        mode: modeToUse,
      });
      setExecSharesText(String(calc.shares));
      setExecCostText(String(calc.stockCost));
    }
  };

  const handleExecPriceChange = (val: string) => {
    const cleaned = val.replace(/[^0-9.]/g, '');
    setExecPriceText(cleaned);
    recalcExecFromPrice(cleaned);
  };

  const handleExecSharesChange = (val: string) => {
    const cleaned = val.replace(/[^0-9.]/g, '');
    setExecSharesText(cleaned);
    if (!execPlan) return;
    const info = getEffectivePriceInfo(execPlan);
    const shares = Number(cleaned) || 0;
    const price = Number(execPriceText) || 0;
    if (shares > 0 && price > 0 && info.currency === 'TWD') {
      setExecCostText(String(Math.round(shares * price)));
    }
  };

  const handleConfirmExecution = async () => {
    if (!execPlan) return;
    const stockCost = Math.max(0, Math.round(Number(execCostText) || 0));
    const fee = Math.max(0, Math.round(Number(execFeeText) || 0));
    const shares = Math.max(0, Number(execSharesText) || 0);
    const execPrice = Number(execPriceText) || 0;

    if (stockCost <= 0) {
      Alert.alert(
        '扣款金額為 0',
        '若本次單價高於扣款上限導致不足 1 股，可調高股數或直接輸入實際扣款金額再送出。'
      );
      return;
    }

    setExecSubmitting(true);
    try {
      await logDcaExecution(execPlan, {
        actualStockCost: stockCost,
        fee,
        sharesBought: shares,
        executionPrice: execPrice > 0 ? execPrice : undefined,
      });
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setExecPlan(null);
      onDataChanged();
    } catch (err) {
      Alert.alert('寫入扣款失敗', String(err));
    } finally {
      setExecSubmitting(false);
    }
  };

  const handleStopPlan = (plan: DcaPlan) => {
    Alert.alert(
      '終止這筆定期定額？',
      `終止「${plan.symbol} ${plan.name}」後將移至底部歷史區、不再計入每月投入，但已累計的 ${formatCurrency(
        plan.total_invested
      )}（${plan.invested_count} 次）會完整保留！`,
      [
        { text: '取消', style: 'cancel' },
        {
          text: '確定終止',
          style: 'destructive',
          onPress: async () => {
            await setDcaPlanStatus(plan.id, 'stopped');
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
            onDataChanged();
          },
        },
      ]
    );
  };

  const handleResumePlan = async (plan: DcaPlan) => {
    await setDcaPlanStatus(plan.id, 'active');
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    onDataChanged();
  };

  const handleDelete = (plan: DcaPlan) => {
    Alert.alert('刪除定期定額計畫？', `確定要刪除「${plan.symbol} ${plan.name}」嗎？`, [
      { text: '取消', style: 'cancel' },
      {
        text: '刪除',
        style: 'destructive',
        onPress: async () => {
          await deleteDcaPlan(plan.id);
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
          onDataChanged();
        },
      },
    ]);
  };

  const previewMonthly =
    (Number(amountText) || 0) * countDeductDaysPerMonth(deductDays || '6');

  const formPurchasePreview = useMemo(() => {
    const budget = Number(amountText) || 0;
    const fee = Number(feeText) || 0;
    const price = formQuote?.price ?? 0;
    const currency = formQuote?.currency ?? (isLikelyTwSymbol(symbol) ? 'TWD' : 'USD');
    if (price <= 0 || currency !== 'TWD' || budget <= 0) return null;
    return calculateDcaPurchase({
      budgetAmount: budget,
      unitPrice: price,
      fee,
      mode: buyMode,
    });
  }, [amountText, feeText, formQuote, symbol, buyMode]);

  const execCurrency = execPlan ? getEffectivePriceInfo(execPlan).currency : 'TWD';
  const execBudgetDiff = execPlan
    ? Math.round(execPlan.amount) - (Math.round(Number(execCostText) || 0))
    : 0;
  const execTotalOutflow =
    Math.max(0, Math.round(Number(execCostText) || 0)) +
    Math.max(0, Math.round(Number(execFeeText) || 0));

  return (
    <View>
      {/* DCA Hero Summary */}
      <View style={styles.heroCard}>
        <View style={styles.heroHeaderRow}>
          <View style={{ flex: 1 }}>
            <Text style={styles.heroLabel}>每月定期定額上限總計</Text>
            <Text style={styles.heroAmount}>
              {formatCurrency(summary.monthlyTotal)}
              <Text style={styles.heroUnit}> / 月</Text>
            </Text>
          </View>
          <View style={styles.heroBtnCol}>
            <Pressable style={styles.addBtn} onPress={openAddModal}>
              <Ionicons name="add" size={17} color="#0F172A" />
              <Text style={styles.addBtnText}>新增投資</Text>
            </Pressable>
            {plans.length > 0 ? (
              <Pressable
                style={styles.refreshPriceBtn}
                onPress={() => {
                  Haptics.selectionAsync();
                  refreshQuotesForPlans(plans, true);
                }}
                disabled={refreshingQuotes}
              >
                {refreshingQuotes ? (
                  <ActivityIndicator size="small" color="#5EEAD4" />
                ) : (
                  <Ionicons name="refresh" size={13} color="#5EEAD4" />
                )}
                <Text style={styles.refreshPriceText}>
                  {refreshingQuotes ? '查價中...' : '更新市價'}
                </Text>
              </Pressable>
            ) : null}
          </View>
        </View>

        <View style={styles.heroStatsRow}>
          <View style={styles.heroChip}>
            <Text style={styles.heroChipLabel}>年化上限</Text>
            <Text style={styles.heroChipValue} numberOfLines={1}>
              {formatCurrency(summary.yearlyTotal)}
            </Text>
          </View>
          <View style={styles.heroChip}>
            <Text style={styles.heroChipLabel}>已累計投入</Text>
            <Text
              style={[styles.heroChipValue, { color: '#5EEAD4' }]}
              numberOfLines={1}
            >
              {formatCurrency(summary.cumulativeTotal)}
            </Text>
          </View>
          <View style={styles.heroChip}>
            <Text style={styles.heroChipLabel}>啟用標的</Text>
            <Text style={styles.heroChipValue}>{summary.activeCount} 檔</Text>
          </View>
        </View>

        {summary.hasHoldingsValue ? (
          <View style={styles.heroMarketBar}>
            <Text style={styles.heroMarketLabel}>台股持股估算市值</Text>
            <View style={styles.heroMarketRight}>
              <Text style={styles.heroMarketVal}>
                {formatCurrency(summary.twMarketValue)}
              </Text>
              <Text
                style={[
                  styles.heroMarketPnl,
                  summary.twUnrealizedPnl >= 0 ? styles.pnlUp : styles.pnlDown,
                ]}
              >
                {summary.twUnrealizedPnl >= 0 ? '+' : ''}
                {formatCurrency(summary.twUnrealizedPnl)} (
                {summary.twUnrealizedPnl >= 0 ? '+' : ''}
                {summary.twReturnPct.toFixed(1)}%)
              </Text>
            </View>
          </View>
        ) : null}
      </View>

      {/* Plans List */}
      {ongoingPlans.length === 0 ? (
        <View style={styles.emptyCard}>
          <Ionicons name="pie-chart-outline" size={40} color={Colors.inkMuted} />
          <Text style={styles.emptyTitle}>建立你的定期定額存股計畫</Text>
          <Text style={styles.emptyDesc}>
            輸入代號或中文名稱自動帶入標的與即時市價，自動計算台股整股實際扣款額與未用完餘額，同步追蹤持股與損益！
          </Text>
          <Pressable style={styles.emptyAddBtn} onPress={openAddModal}>
            <Ionicons name="add-circle-outline" size={18} color="#FFFFFF" />
            <Text style={styles.emptyAddBtnText}>新增第一檔定期定額</Text>
          </Pressable>
        </View>
      ) : (
        ongoingPlans.map((plan) => {
          const isActive = plan.is_active === 1;
          const timesPerMonth = countDeductDaysPerMonth(plan.deduct_days);
          const monthlySubtotal = plan.amount * timesPerMonth;
          const priceInfo = getEffectivePriceInfo(plan);
          const buyModeEffective: DcaBuyMode =
            plan.buy_mode ?? (isLikelyTwSymbol(plan.symbol) ? 'whole_shares' : 'exact_amount');

          const estSingle =
            priceInfo.price > 0 && priceInfo.currency === 'TWD'
              ? calculateDcaPurchase({
                  budgetAmount: plan.amount,
                  unitPrice: priceInfo.price,
                  fee: plan.fee,
                  mode: buyModeEffective,
                })
              : null;

          const marketValue =
            plan.total_shares > 0 &&
            priceInfo.price > 0 &&
            priceInfo.currency === 'TWD'
              ? Math.round(plan.total_shares * priceInfo.price)
              : null;
          const unrealizedPnl =
            marketValue !== null ? marketValue - plan.total_invested : null;
          const returnPct =
            unrealizedPnl !== null && plan.total_invested > 0
              ? (unrealizedPnl / plan.total_invested) * 100
              : null;

          return (
            <View
              key={plan.id}
              style={[styles.planCard, !isActive && styles.planCardPaused]}
            >
              <View style={styles.accentBar} />
              <View style={styles.planBody}>
                <View style={styles.topRow}>
                  <View style={styles.titleLine}>
                    <View style={styles.symbolBadge}>
                      <Text style={styles.symbolText}>{plan.symbol}</Text>
                    </View>
                    <Text style={styles.planName} numberOfLines={1}>
                      {plan.name}
                    </Text>
                    {priceInfo.price > 0 ? (
                      <View style={styles.priceBadge}>
                        <Text style={styles.priceBadgeVal}>
                          {formatPriceText(priceInfo.price, priceInfo.currency)}
                        </Text>
                        {priceInfo.changePercent !== null ? (
                          <Text
                            style={[
                              styles.priceBadgeChg,
                              priceInfo.changePercent > 0
                                ? styles.twUpText
                                : priceInfo.changePercent < 0
                                  ? styles.twDownText
                                  : null,
                            ]}
                          >
                            {priceInfo.changePercent > 0 ? '+' : ''}
                            {priceInfo.changePercent.toFixed(1)}%
                          </Text>
                        ) : null}
                      </View>
                    ) : null}
                  </View>

                  <View style={styles.metaPillRow}>
                    {plan.broker ? (
                      <View style={styles.brokerPill}>
                        <Text style={styles.brokerText}>{plan.broker}</Text>
                      </View>
                    ) : null}
                    <View style={styles.modePill}>
                      <Text style={styles.modePillText}>
                        {buyModeEffective === 'whole_shares'
                          ? '台股整股(不超扣)'
                          : '足額扣款'}
                      </Text>
                    </View>
                    <Text style={styles.planMeta} numberOfLines={1}>
                      每月 {plan.deduct_days} 號（{timesPerMonth}次）· 費 {formatCurrency(plan.fee)}
                    </Text>
                  </View>
                </View>

                <View style={styles.priceRow}>
                  <Text style={styles.monthlyPrice}>
                    {formatCurrency(monthlySubtotal)}
                    <Text style={styles.priceUnit}> / 月上限</Text>
                  </Text>
                  <Text style={styles.subHint}>
                    單次上限 {formatCurrency(plan.amount)} · 累計投入{' '}
                    {formatCurrency(plan.total_invested)}（{plan.invested_count} 次
                    {plan.total_shares > 0
                      ? ` · 持有 ${formatSharesText(plan.total_shares)} 股`
                      : ''}
                    ）
                  </Text>
                </View>

                {/* Real-time estimated actual debit box */}
                {estSingle ? (
                  <View
                    style={[
                      styles.estimateBox,
                      estSingle.insufficient && styles.estimateBoxWarn,
                    ]}
                  >
                    {estSingle.insufficient ? (
                      <Text style={styles.estimateWarnText}>
                        ⚠️ 現價 {formatPriceText(priceInfo.price)} 高於單次上限{' '}
                        {formatCurrency(plan.amount)}，不足 1 股無法買進！
                      </Text>
                    ) : buyModeEffective === 'whole_shares' ? (
                      <Text style={styles.estimateText}>
                        📊 依現價預估單次買{' '}
                        <Text style={styles.estimateBold}>
                          {estSingle.shares} 股
                        </Text>
                        ，實扣{' '}
                        <Text style={styles.estimateBold}>
                          {formatCurrency(estSingle.totalOutflow)}
                        </Text>
                        （未扣餘額 {formatCurrency(estSingle.unspent)}）
                      </Text>
                    ) : (
                      <Text style={styles.estimateText}>
                        📊 依現價預估單次買約{' '}
                        <Text style={styles.estimateBold}>
                          {formatSharesText(estSingle.shares)} 股
                        </Text>
                        ，實扣 {formatCurrency(estSingle.totalOutflow)}
                      </Text>
                    )}
                  </View>
                ) : null}

                {/* Holdings Market Value & Unrealized P/L */}
                {marketValue !== null && unrealizedPnl !== null ? (
                  <View style={styles.holdingBar}>
                    <Text style={styles.holdingBarLeft}>
                      估算市值 {formatCurrency(marketValue)}
                    </Text>
                    <Text
                      style={[
                        styles.holdingBarPnl,
                        unrealizedPnl >= 0 ? styles.twUpText : styles.twDownText,
                      ]}
                    >
                      {unrealizedPnl >= 0 ? '+' : ''}
                      {formatCurrency(unrealizedPnl)}
                      {returnPct !== null
                        ? ` (${unrealizedPnl >= 0 ? '+' : ''}${returnPct.toFixed(1)}%)`
                        : ''}
                    </Text>
                  </View>
                ) : null}

                <View style={styles.actionsRow}>
                  <Pressable
                    style={({ pressed }) => [
                      styles.logBtn,
                      pressed && { opacity: 0.75 },
                    ]}
                    onPress={() => openExecutionModal(plan)}
                  >
                    <Ionicons
                      name="checkmark-done-outline"
                      size={15}
                      color={Colors.primaryDark}
                    />
                    <Text style={styles.logBtnText}>計入本次扣款</Text>
                  </Pressable>

                  <View style={styles.rightTools}>
                    <Pressable
                      style={styles.iconBtn}
                      onPress={() => handleStopPlan(plan)}
                      hitSlop={8}
                    >
                      <Ionicons
                        name="stop-circle-outline"
                        size={19}
                        color={Colors.warning}
                      />
                    </Pressable>
                    <Pressable
                      style={styles.iconBtn}
                      onPress={() => openEditModal(plan)}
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
                      onPress={() => handleDelete(plan)}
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
                        await toggleDcaPlanActive(plan.id, val);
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

      {/* Stopped DCA Plans Archive */}
      {stoppedPlans.length > 0 ? (
        <View style={styles.archiveSection}>
          <Pressable
            style={styles.archiveHeader}
            onPress={() => {
              Haptics.selectionAsync();
              setShowStopped((v) => !v);
            }}
          >
            <Text style={styles.archiveHeaderText}>
              已終止定期定額（{stoppedPlans.length} 檔 · 累計本金已保留）
            </Text>
            <Ionicons
              name={showStopped ? 'chevron-up' : 'chevron-down'}
              size={16}
              color={Colors.inkMuted}
            />
          </Pressable>

          {showStopped
            ? stoppedPlans.map((plan) => (
                <View key={plan.id} style={styles.archivedCard}>
                  <View style={{ flex: 1 }}>
                    <View style={styles.titleLine}>
                      <View style={styles.stoppedPill}>
                        <Text style={styles.stoppedPillText}>已終止</Text>
                      </View>
                      <Text style={styles.archivedName} numberOfLines={1}>
                        {plan.symbol} {plan.name}
                      </Text>
                    </View>
                    <Text style={styles.archivedMeta}>
                      累計投入 {formatCurrency(plan.total_invested)}（
                      {plan.invested_count} 次
                      {plan.total_shares > 0
                        ? ` · ${formatSharesText(plan.total_shares)} 股`
                        : ''}
                      ）{plan.ended_at ? ` · 終止於 ${plan.ended_at}` : ''}
                    </Text>
                  </View>
                  <Pressable
                    style={styles.resumeBtn}
                    onPress={() => handleResumePlan(plan)}
                  >
                    <Text style={styles.resumeBtnText}>重啟</Text>
                  </Pressable>
                  <Pressable
                    style={styles.iconBtn}
                    onPress={() => handleDelete(plan)}
                    hitSlop={8}
                  >
                    <Ionicons
                      name="trash-outline"
                      size={17}
                      color={Colors.inkMuted}
                    />
                  </Pressable>
                </View>
              ))
            : null}
        </View>
      ) : null}

      {/* Execution Confirmation Modal (Live Price + Real Debit / Remainder Calculator) */}
      <Modal
        visible={execPlan !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setExecPlan(null)}
      >
        <KeyboardAvoidingView
          style={styles.execBackdrop}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <View style={styles.execCard}>
            <View style={styles.execHeader}>
              <View style={{ flex: 1 }}>
                <Text style={styles.execTitle}>
                  確認本次扣款：{execPlan?.symbol} {execPlan?.name}
                </Text>
                <Text style={styles.execSub}>
                  設定上限 {formatCurrency(execPlan?.amount ?? 0)}
                  {execLoadingPrice ? ' · 正在抓最新市價...' : ''}
                </Text>
              </View>
              <Pressable onPress={() => setExecPlan(null)} hitSlop={10}>
                <Ionicons name="close" size={22} color={Colors.inkMuted} />
              </Pressable>
            </View>

            {/* Mode toggle */}
            <View style={styles.execModeRow}>
              <Pressable
                style={[
                  styles.execModeBtn,
                  execMode === 'whole_shares' && styles.execModeBtnActive,
                ]}
                onPress={() => {
                  Haptics.selectionAsync();
                  setExecMode('whole_shares');
                  recalcExecFromPrice(execPriceText, 'whole_shares');
                }}
              >
                <Text
                  style={[
                    styles.execModeText,
                    execMode === 'whole_shares' && styles.execModeTextActive,
                  ]}
                >
                  台股整股（向下取整）
                </Text>
              </Pressable>
              <Pressable
                style={[
                  styles.execModeBtn,
                  execMode === 'exact_amount' && styles.execModeBtnActive,
                ]}
                onPress={() => {
                  Haptics.selectionAsync();
                  setExecMode('exact_amount');
                  recalcExecFromPrice(execPriceText, 'exact_amount');
                }}
              >
                <Text
                  style={[
                    styles.execModeText,
                    execMode === 'exact_amount' && styles.execModeTextActive,
                  ]}
                >
                  足額扣款（美股／基金）
                </Text>
              </Pressable>
            </View>

            <View style={styles.fieldRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.fieldLabel}>
                  成交均價 ({execCurrency})
                </Text>
                <TextInput
                  style={styles.textInput}
                  value={execPriceText}
                  onChangeText={handleExecPriceChange}
                  keyboardType="decimal-pad"
                  placeholder="依最新市價"
                  placeholderTextColor={Colors.inkMuted}
                />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.fieldLabel}>買進股數</Text>
                <TextInput
                  style={styles.textInput}
                  value={execSharesText}
                  onChangeText={handleExecSharesChange}
                  keyboardType="decimal-pad"
                  placeholder="0"
                  placeholderTextColor={Colors.inkMuted}
                />
              </View>
            </View>

            <View style={[styles.fieldRow, { marginTop: 10 }]}>
              <View style={{ flex: 1 }}>
                <Text style={styles.fieldLabel}>實際成交股款 (NT$)</Text>
                <TextInput
                  style={styles.textInput}
                  value={execCostText}
                  onChangeText={(t) => setExecCostText(t.replace(/[^0-9]/g, ''))}
                  keyboardType="number-pad"
                  placeholder="5000"
                  placeholderTextColor={Colors.inkMuted}
                />
              </View>
              <View style={{ width: 105 }}>
                <Text style={styles.fieldLabel}>手續費 (NT$)</Text>
                <TextInput
                  style={styles.textInput}
                  value={execFeeText}
                  onChangeText={(t) => setExecFeeText(t.replace(/[^0-9]/g, ''))}
                  keyboardType="number-pad"
                  placeholder="1"
                  placeholderTextColor={Colors.inkMuted}
                />
              </View>
            </View>

            <View style={styles.execSummaryBox}>
              <View style={styles.execSummaryLine}>
                <Text style={styles.execSummaryLabel}>本次實際總扣款</Text>
                <Text style={styles.execSummaryVal}>
                  {formatCurrency(execTotalOutflow)}
                </Text>
              </View>
              {execCurrency === 'TWD' && execBudgetDiff > 0 ? (
                <Text style={styles.execRemainderHint}>
                  💡 未滿 1 股餘額 {formatCurrency(execBudgetDiff)} 不會扣款（保留在交割戶）；若券商成交均價略有差異，可直接微調上方數字。
                </Text>
              ) : execCurrency === 'USD' ? (
                <Text style={styles.execRemainderHint}>
                  💡 美股複委託扣款：上方「實際成交股款」請依券商實際扣款台幣金額確認或微調。
                </Text>
              ) : (
                <Text style={styles.execRemainderHint}>
                  💡 若券商實際成交均價不同，改上方均價或股款就會即時重算！
                </Text>
              )}
            </View>

            <View style={styles.execBtnsRow}>
              <Pressable
                style={styles.execCancelBtn}
                onPress={() => setExecPlan(null)}
              >
                <Text style={styles.execCancelText}>取消</Text>
              </Pressable>
              <Pressable
                style={[
                  styles.execConfirmBtn,
                  execSubmitting && { opacity: 0.6 },
                ]}
                onPress={handleConfirmExecution}
                disabled={execSubmitting}
              >
                <Ionicons name="checkmark-circle" size={17} color="#FFFFFF" />
                <Text style={styles.execConfirmText}>
                  {execSubmitting
                    ? '寫入中...'
                    : `確定扣款 ${formatCurrency(execTotalOutflow)}`}
                </Text>
              </Pressable>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Add / Edit DCA Modal */}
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
              {editingPlan ? '編輯定期定額' : '新增定期定額投資'}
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
            {!editingPlan ? (
              <View style={styles.fieldBlock}>
                <Text style={styles.fieldLabel}>熱門存股標的一鍵帶入</Text>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.presetsRow}
                >
                  {DCA_PRESETS.map((p) => (
                    <Pressable
                      key={p.symbol}
                      style={styles.presetChip}
                      onPress={() => applyPreset(p)}
                    >
                      <Text style={styles.presetSymbol}>{p.symbol}</Text>
                      <Text style={styles.presetName}>{p.name}</Text>
                    </Pressable>
                  ))}
                </ScrollView>
              </View>
            ) : null}

            {/* Bidirectional Symbol <-> Name Input */}
            <View style={styles.labelWithAction}>
              <Text style={styles.fieldLabel}>
                標的代號 ↔ 名稱（雙向自動帶入）
              </Text>
              <Pressable
                style={styles.lookupBtn}
                onPress={handleManualLookup}
                disabled={fetchingFormQuote}
              >
                {fetchingFormQuote ? (
                  <ActivityIndicator size="small" color={Colors.primary} />
                ) : (
                  <Ionicons
                    name="search-outline"
                    size={13}
                    color={Colors.primary}
                  />
                )}
                <Text style={styles.lookupBtnText}>
                  {fetchingFormQuote ? '查詢中' : '查名稱/市價'}
                </Text>
              </Pressable>
            </View>

            <View style={styles.fieldRow}>
              <View style={[styles.fieldBlock, { width: 118 }]}>
                <TextInput
                  style={styles.textInput}
                  value={symbol}
                  onChangeText={handleSymbolInputChange}
                  placeholder="代號 006208"
                  placeholderTextColor={Colors.inkMuted}
                  autoCapitalize="characters"
                />
              </View>
              <View style={[styles.fieldBlock, { flex: 1 }]}>
                <TextInput
                  style={styles.textInput}
                  value={name}
                  onChangeText={handleNameInputChange}
                  placeholder="或打名稱：富邦台50、台積電"
                  placeholderTextColor={Colors.inkMuted}
                />
              </View>
            </View>

            {/* Bidirectional Autocomplete Suggestions */}
            {suggestions.length > 0 || searchingOnline ? (
              <View style={styles.suggestionBox}>
                {suggestions.map((item) => (
                  <Pressable
                    key={`${item.market}_${item.symbol}`}
                    style={({ pressed }) => [
                      styles.suggestionRow,
                      pressed && { backgroundColor: Colors.primaryLight },
                    ]}
                    onPress={() => handleSelectSuggestion(item)}
                  >
                    <View style={styles.suggestionSymPill}>
                      <Text style={styles.suggestionSymText}>{item.symbol}</Text>
                    </View>
                    <Text style={styles.suggestionName} numberOfLines={1}>
                      {item.name}
                    </Text>
                    <Text style={styles.suggestionMarket}>
                      {item.market === 'TW' ? '台股' : '美股'}
                    </Text>
                  </Pressable>
                ))}
                {searchingOnline ? (
                  <View style={styles.searchingRow}>
                    <ActivityIndicator size="small" color={Colors.primary} />
                    <Text style={styles.searchingText}>
                      正在搜尋全市場標的...
                    </Text>
                  </View>
                ) : null}
              </View>
            ) : null}

            {/* Live Price & Purchase Preview Banner */}
            <View style={styles.previewBanner}>
              <View style={styles.previewTopRow}>
                <Text style={styles.previewLabel}>預估每月上限投入</Text>
                {formQuote ? (
                  <View style={styles.previewQuotePill}>
                    <Text style={styles.previewQuoteText}>
                      現價 {formatPriceText(formQuote.price, formQuote.currency)}
                    </Text>
                  </View>
                ) : null}
              </View>
              <Text style={styles.previewVal}>
                {formatCurrency(previewMonthly)} / 月（年約{' '}
                {formatCurrency(previewMonthly * 12)}）
              </Text>
              {formPurchasePreview ? (
                <Text style={styles.previewSubCalc}>
                  {formPurchasePreview.insufficient
                    ? `⚠️ 現價高於單次上限 ${formatCurrency(Number(amountText) || 0)}，不足 1 股無法扣款`
                    : buyMode === 'whole_shares'
                      ? `依現價單次約買 ${formPurchasePreview.shares} 股 → 實扣 ${formatCurrency(
                          formPurchasePreview.totalOutflow
                        )}（剩 ${formatCurrency(formPurchasePreview.unspent)} 不扣）`
                      : `依現價單次約買 ${formatSharesText(
                          formPurchasePreview.shares
                        )} 股 → 實扣 ${formatCurrency(
                          formPurchasePreview.totalOutflow
                        )}`}
                </Text>
              ) : null}
            </View>

            {/* Buy Mode Switch */}
            <View style={styles.fieldBlock}>
              <Text style={styles.fieldLabel}>扣款計算方式</Text>
              <View style={styles.execModeRow}>
                <Pressable
                  style={[
                    styles.execModeBtn,
                    buyMode === 'whole_shares' && styles.execModeBtnActive,
                  ]}
                  onPress={() => {
                    Haptics.selectionAsync();
                    setBuyMode('whole_shares');
                  }}
                >
                  <Text
                    style={[
                      styles.execModeText,
                      buyMode === 'whole_shares' && styles.execModeTextActive,
                    ]}
                  >
                    台股整股（向下取整不超扣）
                  </Text>
                </Pressable>
                <Pressable
                  style={[
                    styles.execModeBtn,
                    buyMode === 'exact_amount' && styles.execModeBtnActive,
                  ]}
                  onPress={() => {
                    Haptics.selectionAsync();
                    setBuyMode('exact_amount');
                  }}
                >
                  <Text
                    style={[
                      styles.execModeText,
                      buyMode === 'exact_amount' && styles.execModeTextActive,
                    ]}
                  >
                    足額扣款（美股／基金）
                  </Text>
                </Pressable>
              </View>
            </View>

            <View style={styles.fieldRow}>
              <View style={[styles.fieldBlock, { flex: 1 }]}>
                <Text style={styles.fieldLabel}>每次扣款上限 (NT$)</Text>
                <TextInput
                  style={styles.textInput}
                  value={amountText}
                  onChangeText={(t) => setAmountText(t.replace(/[^0-9]/g, ''))}
                  placeholder="5000"
                  placeholderTextColor={Colors.inkMuted}
                  keyboardType="number-pad"
                />
              </View>
              <View style={[styles.fieldBlock, { width: 120 }]}>
                <Text style={styles.fieldLabel}>單次手續費</Text>
                <TextInput
                  style={styles.textInput}
                  value={feeText}
                  onChangeText={(t) => setFeeText(t.replace(/[^0-9]/g, ''))}
                  placeholder="1"
                  placeholderTextColor={Colors.inkMuted}
                  keyboardType="number-pad"
                />
              </View>
            </View>

            <View style={styles.fieldBlock}>
              <Text style={styles.fieldLabel}>
                每月扣款日（多日用逗號分隔，例：6,16,26）
              </Text>
              <View style={styles.dayPresetsRow}>
                {DEDUCT_DAY_PRESETS.map((opt) => (
                  <Pressable
                    key={opt.val}
                    style={[
                      styles.dayChip,
                      deductDays === opt.val && styles.dayChipActive,
                    ]}
                    onPress={() => {
                      Haptics.selectionAsync();
                      setDeductDays(opt.val);
                    }}
                  >
                    <Text
                      style={[
                        styles.dayChipText,
                        deductDays === opt.val && styles.dayChipTextActive,
                      ]}
                    >
                      {opt.label}
                    </Text>
                  </Pressable>
                ))}
              </View>
              <TextInput
                style={styles.textInput}
                value={deductDays}
                onChangeText={setDeductDays}
                placeholder="6,16"
                placeholderTextColor={Colors.inkMuted}
              />
            </View>

            <View style={styles.ongoingTipBox}>
              <Text style={styles.ongoingTipText}>
                💡 已經正在存的標的：填入券商帳上的「已累計投入」、「目前持有股數」與「已扣次數」，即可自動算出目前市值與報酬率！
              </Text>
            </View>

            <View style={styles.fieldRow}>
              <View style={[styles.fieldBlock, { flex: 1 }]}>
                <Text style={styles.fieldLabel}>已累計投入 (NT$)</Text>
                <TextInput
                  style={styles.textInput}
                  value={totalInvestedText}
                  onChangeText={(t) =>
                    setTotalInvestedText(t.replace(/[^0-9]/g, ''))
                  }
                  placeholder="0"
                  placeholderTextColor={Colors.inkMuted}
                  keyboardType="number-pad"
                />
              </View>
              <View style={[styles.fieldBlock, { width: 105 }]}>
                <Text style={styles.fieldLabel}>持有股數</Text>
                <TextInput
                  style={styles.textInput}
                  value={totalSharesText}
                  onChangeText={(t) =>
                    setTotalSharesText(t.replace(/[^0-9.]/g, ''))
                  }
                  placeholder="0"
                  placeholderTextColor={Colors.inkMuted}
                  keyboardType="decimal-pad"
                />
              </View>
              <View style={[styles.fieldBlock, { width: 82 }]}>
                <Text style={styles.fieldLabel}>已扣次數</Text>
                <TextInput
                  style={styles.textInput}
                  value={investedCountText}
                  onChangeText={(t) =>
                    setInvestedCountText(t.replace(/[^0-9]/g, ''))
                  }
                  placeholder="0"
                  placeholderTextColor={Colors.inkMuted}
                  keyboardType="number-pad"
                />
              </View>
            </View>

            <View style={styles.fieldRow}>
              <View style={[styles.fieldBlock, { flex: 1 }]}>
                <Text style={styles.fieldLabel}>券商 / 平台（選填）</Text>
                <TextInput
                  style={styles.textInput}
                  value={broker}
                  onChangeText={setBroker}
                  placeholder="例：永豐大戶投、國泰"
                  placeholderTextColor={Colors.inkMuted}
                />
              </View>
              <View style={[styles.fieldBlock, { flex: 1 }]}>
                <Text style={styles.fieldLabel}>備註（選填）</Text>
                <TextInput
                  style={styles.textInput}
                  value={note}
                  onChangeText={setNote}
                  placeholder="例：長期存股、退休金"
                  placeholderTextColor={Colors.inkMuted}
                />
              </View>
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
    marginBottom: 14,
    gap: 10,
  },
  heroLabel: {
    color: '#94A3B8',
    fontSize: 13,
    marginBottom: 4,
  },
  heroAmount: {
    color: '#FFFFFF',
    fontSize: 27,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  heroUnit: {
    fontSize: 14,
    fontWeight: '500',
    color: '#94A3B8',
  },
  heroBtnCol: {
    alignItems: 'flex-end',
    gap: 7,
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
  refreshPriceBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: 'rgba(94, 234, 212, 0.14)',
  },
  refreshPriceText: {
    color: '#5EEAD4',
    fontSize: 11,
    fontWeight: '700',
  },
  heroStatsRow: {
    flexDirection: 'row',
    gap: 8,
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
    fontSize: 13,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  heroMarketBar: {
    marginTop: 10,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'rgba(148, 163, 184, 0.25)',
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  heroMarketLabel: {
    color: '#CBD5E1',
    fontSize: 12,
    fontWeight: '600',
  },
  heroMarketRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  heroMarketVal: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  heroMarketPnl: {
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  pnlUp: {
    color: '#FCA5A5',
  },
  pnlDown: {
    color: '#6EE7B7',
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
  planCard: {
    flexDirection: 'row',
    backgroundColor: Colors.surface,
    borderRadius: 16,
    marginBottom: 12,
    overflow: 'hidden',
    ...Shadows.card,
  },
  planCardPaused: {
    opacity: 0.65,
  },
  accentBar: {
    width: 5,
    backgroundColor: Colors.primary,
  },
  planBody: {
    flex: 1,
    padding: 14,
  },
  topRow: {
    marginBottom: 8,
    gap: 5,
  },
  titleLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  symbolBadge: {
    backgroundColor: Colors.primaryLight,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  symbolText: {
    fontSize: 12,
    fontWeight: '800',
    color: Colors.primaryDark,
    fontVariant: ['tabular-nums'],
  },
  planName: {
    fontSize: 16,
    fontWeight: '700',
    color: Colors.ink,
    flex: 1,
  },
  priceBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: Colors.surfaceMuted,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
  },
  priceBadgeVal: {
    fontSize: 12,
    fontWeight: '800',
    color: Colors.ink,
    fontVariant: ['tabular-nums'],
  },
  priceBadgeChg: {
    fontSize: 11,
    fontWeight: '700',
    color: Colors.inkSecondary,
    fontVariant: ['tabular-nums'],
  },
  twUpText: {
    color: '#DC2626',
  },
  twDownText: {
    color: '#15803D',
  },
  metaPillRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  brokerPill: {
    backgroundColor: Colors.surfaceMuted,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
  brokerText: {
    fontSize: 11,
    fontWeight: '600',
    color: Colors.inkSecondary,
  },
  modePill: {
    backgroundColor: '#E0F2FE',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
  modePillText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#0369A1',
  },
  planMeta: {
    fontSize: 12,
    color: Colors.inkSecondary,
    flexShrink: 1,
  },
  priceRow: {
    marginBottom: 8,
  },
  monthlyPrice: {
    fontSize: 20,
    fontWeight: '800',
    color: Colors.ink,
    fontVariant: ['tabular-nums'],
  },
  priceUnit: {
    fontSize: 12,
    fontWeight: '500',
    color: Colors.inkSecondary,
  },
  subHint: {
    fontSize: 12,
    color: Colors.inkMuted,
    marginTop: 2,
    fontVariant: ['tabular-nums'],
  },
  estimateBox: {
    backgroundColor: '#F0FDFA',
    borderWidth: 1,
    borderColor: '#CCFBF1',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 7,
    marginBottom: 8,
  },
  estimateBoxWarn: {
    backgroundColor: '#FFFBEB',
    borderColor: '#FDE68A',
  },
  estimateText: {
    fontSize: 12,
    color: Colors.primaryDark,
    lineHeight: 17,
  },
  estimateBold: {
    fontWeight: '800',
  },
  estimateWarnText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#B45309',
    lineHeight: 17,
  },
  holdingBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: Colors.surfaceMuted,
    borderRadius: 9,
    paddingHorizontal: 10,
    paddingVertical: 6,
    marginBottom: 10,
  },
  holdingBarLeft: {
    fontSize: 12,
    fontWeight: '700',
    color: Colors.ink,
    fontVariant: ['tabular-nums'],
  },
  holdingBarPnl: {
    fontSize: 12,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  actionsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: Colors.border,
    paddingTop: 10,
  },
  logBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: Colors.primaryLight,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 10,
  },
  logBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: Colors.primaryDark,
  },
  rightTools: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  iconBtn: {
    padding: 4,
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
    gap: 8,
    backgroundColor: Colors.surface,
    borderRadius: 14,
    padding: 12,
    marginBottom: 8,
    opacity: 0.85,
    ...Shadows.card,
  },
  stoppedPill: {
    backgroundColor: Colors.surfaceMuted,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
  stoppedPillText: {
    fontSize: 11,
    fontWeight: '700',
    color: Colors.inkSecondary,
  },
  archivedName: {
    fontSize: 14,
    fontWeight: '700',
    color: Colors.ink,
    flex: 1,
  },
  archivedMeta: {
    fontSize: 12,
    color: Colors.inkSecondary,
    marginTop: 4,
  },
  resumeBtn: {
    backgroundColor: Colors.primaryLight,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },
  resumeBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: Colors.primaryDark,
  },
  // Execution Confirmation Modal
  execBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.52)',
    justifyContent: 'center',
    padding: 18,
  },
  execCard: {
    backgroundColor: Colors.surface,
    borderRadius: 20,
    padding: 18,
    ...Shadows.floating,
  },
  execHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    marginBottom: 12,
  },
  execTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: Colors.ink,
  },
  execSub: {
    fontSize: 12,
    color: Colors.inkSecondary,
    marginTop: 2,
  },
  execModeRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 12,
  },
  execModeBtn: {
    flex: 1,
    paddingVertical: 8,
    paddingHorizontal: 8,
    borderRadius: 10,
    backgroundColor: Colors.surfaceMuted,
    alignItems: 'center',
  },
  execModeBtnActive: {
    backgroundColor: Colors.primary,
  },
  execModeText: {
    fontSize: 12,
    fontWeight: '600',
    color: Colors.inkSecondary,
  },
  execModeTextActive: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  execSummaryBox: {
    marginTop: 12,
    backgroundColor: Colors.primaryLight,
    borderRadius: 12,
    padding: 12,
  },
  execSummaryLine: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 5,
  },
  execSummaryLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: Colors.primaryDark,
  },
  execSummaryVal: {
    fontSize: 18,
    fontWeight: '800',
    color: Colors.primaryDark,
    fontVariant: ['tabular-nums'],
  },
  execRemainderHint: {
    fontSize: 11,
    color: Colors.inkSecondary,
    lineHeight: 16,
  },
  execBtnsRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 14,
  },
  execCancelBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 12,
    backgroundColor: Colors.surfaceMuted,
    alignItems: 'center',
  },
  execCancelText: {
    fontSize: 14,
    fontWeight: '700',
    color: Colors.inkSecondary,
  },
  execConfirmBtn: {
    flex: 2,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 12,
    borderRadius: 12,
    backgroundColor: Colors.primary,
  },
  execConfirmText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  // Add / Edit Modal
  modalContainer: {
    flex: 1,
    backgroundColor: Colors.background,
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 18,
    paddingVertical: 15,
    backgroundColor: Colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: Colors.border,
  },
  modalTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: Colors.ink,
  },
  modalCancelText: {
    fontSize: 15,
    color: Colors.inkSecondary,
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
  labelWithAction: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  fieldLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: Colors.inkSecondary,
    marginBottom: 6,
  },
  lookupBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: Colors.primaryLight,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
  },
  lookupBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: Colors.primaryDark,
  },
  textInput: {
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 11,
    fontSize: 15,
    color: Colors.ink,
  },
  suggestionBox: {
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: 12,
    marginTop: -8,
    marginBottom: 14,
    overflow: 'hidden',
    ...Shadows.card,
  },
  suggestionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: Colors.border,
  },
  suggestionSymPill: {
    backgroundColor: Colors.primaryLight,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
    minWidth: 56,
    alignItems: 'center',
  },
  suggestionSymText: {
    fontSize: 12,
    fontWeight: '800',
    color: Colors.primaryDark,
    fontVariant: ['tabular-nums'],
  },
  suggestionName: {
    flex: 1,
    fontSize: 14,
    fontWeight: '600',
    color: Colors.ink,
  },
  suggestionMarket: {
    fontSize: 11,
    fontWeight: '600',
    color: Colors.inkMuted,
  },
  searchingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 9,
  },
  searchingText: {
    fontSize: 12,
    color: Colors.inkSecondary,
  },
  presetsRow: {
    gap: 8,
    paddingVertical: 2,
  },
  presetChip: {
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    alignItems: 'center',
  },
  presetSymbol: {
    fontSize: 13,
    fontWeight: '800',
    color: Colors.primaryDark,
  },
  presetName: {
    fontSize: 11,
    color: Colors.inkSecondary,
    marginTop: 2,
  },
  previewBanner: {
    backgroundColor: Colors.cardDark,
    borderRadius: 14,
    padding: 14,
    marginBottom: 16,
  },
  previewTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
  },
  previewLabel: {
    color: '#94A3B8',
    fontSize: 12,
  },
  previewQuotePill: {
    backgroundColor: 'rgba(94, 234, 212, 0.16)',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
  },
  previewQuoteText: {
    color: '#5EEAD4',
    fontSize: 11,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  previewVal: {
    color: '#5EEAD4',
    fontSize: 17,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  previewSubCalc: {
    color: '#CBD5E1',
    fontSize: 12,
    marginTop: 6,
    lineHeight: 17,
  },
  dayPresetsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 8,
  },
  dayChip: {
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: Colors.surfaceMuted,
  },
  dayChipActive: {
    backgroundColor: Colors.primary,
  },
  dayChipText: {
    fontSize: 12,
    fontWeight: '600',
    color: Colors.inkSecondary,
  },
  dayChipTextActive: {
    color: '#FFFFFF',
  },
  ongoingTipBox: {
    backgroundColor: '#EFF6FF',
    borderRadius: 12,
    padding: 11,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: '#BFDBFE',
  },
  ongoingTipText: {
    fontSize: 12,
    color: '#1E40AF',
    lineHeight: 18,
  },
});
