import { useCallback, useEffect, useState } from 'react';
import { Platform } from 'react-native';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const DISMISS_KEY = 'ql_pwa_banner_dismissed_v1';

export interface PwaInstallState {
  /** 是否應顯示網頁版「加入主畫面」入口（已安裝 PWA 或原生 App 時為 false） */
  canShowInstall: boolean;
  /** 首頁橫幅是否被使用者手動按掉 */
  bannerDismissed: boolean;
  /** 是否支援一鍵系統安裝彈窗（Android Chrome / Desktop Edge, Chrome） */
  hasNativePrompt: boolean;
  /** 是否為 iOS 裝置 */
  isIOS: boolean;
  /** 是否在 LINE / IG / FB 等 App 內建瀏覽器開啟 */
  isInAppBrowser: boolean;
  /** 執行安裝：Android 直接彈原生安裝框，iOS 回傳 'show_guide' 開啟視覺引導彈窗 */
  triggerInstall: () => Promise<'installed' | 'dismissed' | 'show_guide'>;
  dismissBanner: () => void;
}

export function usePwaInstall(): PwaInstallState {
  const [deferredPrompt, setDeferredPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [isStandalone, setIsStandalone] = useState(true);
  const [isIOS, setIsIOS] = useState(false);
  const [isInAppBrowser, setIsInAppBrowser] = useState(false);
  const [bannerDismissed, setBannerDismissed] = useState(false);

  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') {
      setIsStandalone(true);
      return;
    }

    const ua = window.navigator?.userAgent ?? '';
    const ios =
      /iPad|iPhone|iPod/.test(ua) ||
      (ua.includes('Macintosh') && 'ontouchend' in document);
    const inApp = /Line\/|FBAN|FBAV|Instagram|MicroMessenger/i.test(ua);
    const standalone =
      window.matchMedia?.('(display-mode: standalone)').matches ||
      Boolean((window.navigator as { standalone?: boolean }).standalone);

    setIsIOS(ios);
    setIsInAppBrowser(inApp);
    setIsStandalone(standalone);

    try {
      if (window.localStorage.getItem(DISMISS_KEY) === '1') {
        setBannerDismissed(true);
      }
    } catch {
      // ignore
    }

    const handleBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const handleAppInstalled = () => {
      setDeferredPrompt(null);
      setIsStandalone(true);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstall);
    window.addEventListener('appinstalled', handleAppInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  const triggerInstall = useCallback(async () => {
    if (deferredPrompt) {
      try {
        await deferredPrompt.prompt();
        const choice = await deferredPrompt.userChoice;
        setDeferredPrompt(null);
        if (choice.outcome === 'accepted') {
          setIsStandalone(true);
          return 'installed' as const;
        }
        return 'dismissed' as const;
      } catch {
        return 'show_guide' as const;
      }
    }
    return 'show_guide' as const;
  }, [deferredPrompt]);

  const dismissBanner = useCallback(() => {
    setBannerDismissed(true);
    try {
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        window.localStorage.setItem(DISMISS_KEY, '1');
      }
    } catch {
      // ignore
    }
  }, []);

  return {
    canShowInstall: Platform.OS === 'web' && !isStandalone,
    bannerDismissed,
    hasNativePrompt: Boolean(deferredPrompt),
    isIOS,
    isInAppBrowser,
    triggerInstall,
    dismissBanner,
  };
}
