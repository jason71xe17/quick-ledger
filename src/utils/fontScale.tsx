import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';

export type FontScalePreset = 'normal' | 'large' | 'xlarge';

export interface FontScaleOption {
  key: FontScalePreset;
  label: string;
  shortLabel: string;
  badge: string;
  desc: string;
  multiplier: number;
  previewSize: number;
}

export const FONT_SCALE_OPTIONS: FontScaleOption[] = [
  {
    key: 'normal',
    label: '標準',
    shortLabel: '標準',
    badge: '100%',
    desc: '預設版面，一屏顯示最多資訊',
    multiplier: 1,
    previewSize: 15,
  },
  {
    key: 'large',
    label: '較大',
    shortLabel: '較大',
    badge: '116%',
    desc: '文字與數字更清晰，日常閱讀舒適',
    multiplier: 1.16,
    previewSize: 17.5,
  },
  {
    key: 'xlarge',
    label: '長輩特大',
    shortLabel: '特大',
    badge: '132%',
    desc: '專為長輩放大內文與行距，好讀不吃力',
    multiplier: 1.32,
    previewSize: 20,
  },
];

const STORAGE_KEY = 'ql_font_scale_preset_v1';
const OVERRIDE_STYLE_ID = 'ql-font-scale-override';

function isValidPreset(val: unknown): val is FontScalePreset {
  return val === 'normal' || val === 'large' || val === 'xlarge';
}

/**
 * 依字體大小分級縮放：
 * - 一般內文/標籤/按鈕 (<= 15px)：完整套用倍率，長輩最有感
 * - 中等標題 (16~22px)：適度放大，避免卡片單行擠爆
 * - 超大金額數字 (> 22px)：溫和放大，維持整齊不換行破版
 */
export function computeScaledPx(px: number, preset: FontScalePreset): number {
  if (preset === 'normal') return px;
  const factor =
    preset === 'xlarge'
      ? px <= 15
        ? 1.32
        : px <= 22
          ? 1.22
          : 1.1
      : px <= 15
        ? 1.16
        : px <= 22
          ? 1.11
          : 1.05;
  return Math.round(px * factor * 10) / 10;
}

function computeScaledLineHeight(lh: number, preset: FontScalePreset): number {
  if (preset === 'normal') return lh;
  const factor =
    preset === 'xlarge'
      ? lh <= 22
        ? 1.32
        : lh <= 30
          ? 1.22
          : 1.1
      : lh <= 22
        ? 1.16
        : lh <= 30
          ? 1.11
          : 1.05;
  return Math.round(lh * factor * 10) / 10;
}

/**
 * 在 Web 端掃描 react-native-web 的 atomic CSS stylesheet，
 * 動態產生覆寫樣式表，讓全 App 所有畫面、彈窗、按鈕與輸入框即時放大且不破版。
 */
function syncWebFontScaleStylesheet(preset: FontScalePreset): number {
  if (Platform.OS !== 'web' || typeof document === 'undefined') return 0;

  const root = document.documentElement;
  root.setAttribute('data-font-scale', preset);

  let overrideEl = document.getElementById(
    OVERRIDE_STYLE_ID
  ) as HTMLStyleElement | null;

  if (preset === 'normal') {
    if (overrideEl) {
      overrideEl.textContent = '';
    }
    return 0;
  }

  if (!overrideEl) {
    overrideEl = document.createElement('style');
    overrideEl.id = OVERRIDE_STYLE_ID;
    document.head.appendChild(overrideEl);
  }

  const rnwStyleEl = document.getElementById(
    'react-native-stylesheet'
  ) as HTMLStyleElement | null;
  const sheet = rnwStyleEl?.sheet;
  const overrideRules: string[] = [];

  // 基礎未指定字級之 Text / Input 預設字體放大
  const baseFontPx = computeScaledPx(14, preset);
  overrideRules.push(
    `html[data-font-scale="${preset}"] .css-text-146c3p1 { font-size: ${baseFontPx}px; }`
  );

  let ruleCount = 0;
  if (sheet) {
    try {
      const rules = sheet.cssRules;
      ruleCount = rules.length;
      const fontSizeRe = /font-size:\s*(\d+(?:\.\d+)?)px/i;
      const lineHeightRe = /line-height:\s*(\d+(?:\.\d+)?)px/i;

      for (let i = 0; i < rules.length; i++) {
        const rule = rules[i];
        if (!(rule instanceof CSSStyleRule)) continue;
        const selector = rule.selectorText;
        if (!selector || !selector.startsWith('.r-')) continue;

        const cssText = rule.cssText;
        if (selector.includes('fontSize')) {
          const m = cssText.match(fontSizeRe);
          if (m) {
            const origPx = parseFloat(m[1]);
            if (Number.isFinite(origPx) && origPx > 0) {
              const scaled = computeScaledPx(origPx, preset);
              overrideRules.push(
                `html[data-font-scale="${preset}"] ${selector} { font-size: ${scaled}px !important; }`
              );
            }
          }
        } else if (selector.includes('lineHeight')) {
          const m = cssText.match(lineHeightRe);
          if (m) {
            const origLh = parseFloat(m[1]);
            if (Number.isFinite(origLh) && origLh > 0) {
              const scaledLh = computeScaledLineHeight(origLh, preset);
              overrideRules.push(
                `html[data-font-scale="${preset}"] ${selector} { line-height: ${scaledLh}px !important; }`
              );
            }
          }
        }
      }
    } catch {
      // ignore CSSOM access errors
    }
  }

  overrideEl.textContent = overrideRules.join('\n');
  return ruleCount;
}

interface FontScaleContextValue {
  preset: FontScalePreset;
  scale: number;
  setPreset: (next: FontScalePreset) => void;
  fs: (basePx: number) => number;
}

const FontScaleContext = createContext<FontScaleContextValue>({
  preset: 'normal',
  scale: 1,
  setPreset: () => {},
  fs: (px) => px,
});

function readInitialWebPreset(): FontScalePreset {
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      if (isValidPreset(saved)) return saved;
    } catch {
      // ignore
    }
  }
  return 'normal';
}

export const FontScaleProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const [preset, setPresetState] = useState<FontScalePreset>(readInitialWebPreset);

  // Native 端讀取持久化字體設定
  useEffect(() => {
    if (Platform.OS === 'web') return;
    let mounted = true;
    AsyncStorage.getItem(STORAGE_KEY)
      .then((saved) => {
        if (mounted && isValidPreset(saved)) {
          setPresetState(saved);
        }
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, []);

  const setPreset = useCallback((next: FontScalePreset) => {
    setPresetState(next);
    try {
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        window.localStorage.setItem(STORAGE_KEY, next);
      } else {
        void AsyncStorage.setItem(STORAGE_KEY, next);
      }
    } catch {
      // ignore
    }
  }, []);

  // Web 端即時套用 + 監聽新掛載畫面/彈窗所動態注入的 atomic CSS 規則
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;

    let lastRuleCount = syncWebFontScaleStylesheet(preset);
    if (preset === 'normal') return;

    let timer: ReturnType<typeof setTimeout> | null = null;
    const scheduleSync = () => {
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        const rnwStyleEl = document.getElementById(
          'react-native-stylesheet'
        ) as HTMLStyleElement | null;
        const currentCount = rnwStyleEl?.sheet?.cssRules?.length ?? 0;
        if (currentCount !== lastRuleCount) {
          lastRuleCount = syncWebFontScaleStylesheet(preset);
        }
      }, 60);
    };

    const observer = new MutationObserver(scheduleSync);
    observer.observe(document.body, { childList: true, subtree: true });

    // 初次掛載補掃一次以確保延遲渲染樣式皆已套用
    const initTimer = setTimeout(() => {
      lastRuleCount = syncWebFontScaleStylesheet(preset);
    }, 250);

    return () => {
      observer.disconnect();
      if (timer) clearTimeout(timer);
      clearTimeout(initTimer);
    };
  }, [preset]);

  const value = useMemo<FontScaleContextValue>(() => {
    const opt =
      FONT_SCALE_OPTIONS.find((o) => o.key === preset) ?? FONT_SCALE_OPTIONS[0];
    return {
      preset,
      scale: opt.multiplier,
      setPreset,
      fs: (basePx: number) => computeScaledPx(basePx, preset),
    };
  }, [preset, setPreset]);

  return (
    <FontScaleContext.Provider value={value}>
      {children}
    </FontScaleContext.Provider>
  );
};

export function useFontScale(): FontScaleContextValue {
  return useContext(FontScaleContext);
}
