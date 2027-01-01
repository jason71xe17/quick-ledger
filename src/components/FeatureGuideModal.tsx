import React from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { Colors, Shadows } from '../theme';

export type GuideActionTarget =
  | 'quick'
  | 'siri'
  | 'subscriptions'
  | 'dividends'
  | 'cloud';

interface FeatureGuideModalProps {
  visible: boolean;
  onClose: () => void;
  onNavigateTarget: (target: GuideActionTarget) => void;
  canShowInstall?: boolean;
  onPressInstallPwa?: () => void;
}

interface FeatureItem {
  id: GuideActionTarget;
  icon: keyof typeof Ionicons.glyphMap;
  iconColor: string;
  iconBg: string;
  title: string;
  subtitle: string;
  tags: string[];
  cta: string;
  highlight?: boolean;
}

const FEATURES: FeatureItem[] = [
  {
    id: 'quick',
    icon: 'flash',
    iconColor: '#0F766E',
    iconBg: '#CCFBF1',
    title: '① 一句話＆3 秒極速記帳（支援口語補記！）',
    subtitle:
      '打字或口說「7-11 拿鐵 55」、「12月10號牛肉麵 180」、「上週五聚餐 800」，自動拆金額、分類與跨年日期，搭配快捷金額鍵 3 秒搞定。',
    tags: ['自動分類', '口語補記過去日期', '跨年自動判斷'],
    cta: '開始秒記',
  },
  {
    id: 'siri',
    icon: 'mic',
    iconColor: '#2563EB',
    iconBg: '#DBEAFE',
    title: '② Siri 語音＆銀行信／Apple Pay 全自動入帳',
    subtitle:
      '5 秒一鍵安裝「秒記（Siri 語音）」與「秒記 銀行信（涵蓋 LINE Pay 綁卡、Uber Eats、網購）」兩顆官方捷徑！支援口語補記過去日期與 10 分鐘自動去重，全程零彈窗不跳 Safari。',
    tags: ['5 秒一鍵安裝', 'LINE Pay 綁卡自動記', '10 分鐘去重'],
    cta: '去一鍵安裝捷徑',
    highlight: true,
  },
  {
    id: 'subscriptions',
    icon: 'repeat',
    iconColor: '#4F46E5',
    iconBg: '#E0E7FF',
    title: '③ 訂閱、房貸寬限期＆定期定額',
    subtitle:
      '統一管理月費訂閱、房貸／信貸（支援寬限期只還息試算、一鍵轉貸、提前結清）與 ETF 定期定額，每月固定支出清清楚楚。',
    tags: ['房貸寬限期', '一鍵轉貸', 'ETF 定投追蹤'],
    cta: '看固定計畫',
  },
  {
    id: 'dividends',
    icon: 'trending-up',
    iconColor: '#059669',
    iconBg: '#D1FAE5',
    title: '④ 台股配息＆實領股利試算',
    subtitle:
      '輸入持有股數與每股配息，自動扣除銀行匯費與二代健保（2.11% 門檻），一眼看懂實領金額並一鍵轉記為本月收入。',
    tags: ['2.11% 二代健保', '匯費試算', '一鍵記收入'],
    cta: '試算股息',
  },
  {
    id: 'cloud',
    icon: 'cloud-done',
    iconColor: '#0284C7',
    iconBg: '#E0F2FE',
    title: '⑤ 離線秒記＋跨手機雲端同步',
    subtitle:
      '免註冊即可完全離線使用；登入雲端帳號後資料獨立加密隔離，換手機一鍵還原，且自動同步 Siri 與 Apple Pay 背景入帳。',
    tags: ['免登入可用', '跨裝置還原', '專屬獨立隔離'],
    cta: '登入／查看雲端',
  },
];

export const FeatureGuideModal: React.FC<FeatureGuideModalProps> = ({
  visible,
  onClose,
  onNavigateTarget,
  canShowInstall = false,
  onPressInstallPwa,
}) => {
  const handleSelect = (target: GuideActionTarget) => {
    Haptics.selectionAsync();
    onNavigateTarget(target);
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <View style={styles.root}>
        {/* Top Hero Banner */}
        <View style={styles.header}>
          <View style={styles.headerTopRow}>
            <View style={styles.brandPill}>
              <Ionicons name="sparkles" size={13} color="#0F172A" />
              <Text style={styles.brandPillText}>30 秒重點導覽</Text>
            </View>
            <Pressable
              style={styles.closeBtn}
              onPress={() => {
                Haptics.selectionAsync();
                onClose();
              }}
              hitSlop={10}
            >
              <Ionicons name="close" size={20} color="#E2E8F0" />
            </Pressable>
          </View>
          <Text style={styles.heroTitle}>歡迎使用 秒記 QuickLedger</Text>
          <Text style={styles.heroSub}>
            為台灣日常消費打造的極速記帳工具，這 5 個亮點功能讓你記帳不再半途而廢：
          </Text>
        </View>

        <ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
        >
          {canShowInstall && onPressInstallPwa ? (
            <Pressable
              style={({ pressed }) => [
                styles.installBanner,
                pressed && { opacity: 0.88 },
              ]}
              onPress={() => {
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                onPressInstallPwa();
              }}
            >
              <View style={styles.installIconBox}>
                <Ionicons name="add-circle" size={22} color="#0F172A" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.installTitle}>加入手機主畫面（像原生 App 一樣用）</Text>
                <Text style={styles.installSub}>
                  點此看 3 秒步驟，放上桌面全螢幕秒開、免找網址！
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color="#0F172A" />
            </Pressable>
          ) : null}

          {FEATURES.map((item) => (
            <Pressable
              key={item.id}
              style={({ pressed }) => [
                styles.card,
                item.highlight && styles.cardHighlight,
                pressed && { opacity: 0.9 },
              ]}
              onPress={() => handleSelect(item.id)}
            >
              <View style={styles.cardTopRow}>
                <View
                  style={[styles.iconBox, { backgroundColor: item.iconBg }]}
                >
                  <Ionicons
                    name={item.icon}
                    size={20}
                    color={item.iconColor}
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <View style={styles.titleLine}>
                    <Text style={styles.cardTitle}>{item.title}</Text>
                    {item.highlight ? (
                      <View style={styles.hotBadge}>
                        <Text style={styles.hotBadgeText}>必玩</Text>
                      </View>
                    ) : null}
                  </View>
                  <Text style={styles.cardSub}>{item.subtitle}</Text>
                </View>
              </View>

              <View style={styles.cardFooter}>
                <View style={styles.tagsWrap}>
                  {item.tags.map((t) => (
                    <View key={t} style={styles.tagPill}>
                      <Text style={styles.tagText}>{t}</Text>
                    </View>
                  ))}
                </View>
                <View style={styles.ctaWrap}>
                  <Text style={styles.ctaText}>{item.cta}</Text>
                  <Ionicons
                    name="arrow-forward"
                    size={13}
                    color={Colors.primary}
                  />
                </View>
              </View>
            </Pressable>
          ))}

          <Text style={styles.reopenHint}>
            隨時可點首頁右上角的「?」按鈕再次打開這份功能導覽。
          </Text>
        </ScrollView>

        <View style={styles.footer}>
          <Pressable
            style={({ pressed }) => [
              styles.startBtn,
              pressed && { opacity: 0.88 },
            ]}
            onPress={() => {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              onClose();
            }}
          >
            <Ionicons name="flash" size={18} color="#FFFFFF" />
            <Text style={styles.startBtnText}>我知道了，馬上開始秒記！</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: Colors.background,
  },
  header: {
    backgroundColor: Colors.cardDark,
    paddingHorizontal: 20,
    paddingTop: 20,
    paddingBottom: 18,
  },
  headerTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  brandPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#5EEAD4',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  brandPillText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#0F172A',
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: 'rgba(255,255,255,0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroTitle: {
    fontSize: 22,
    fontWeight: '800',
    color: '#FFFFFF',
    marginBottom: 4,
  },
  heroSub: {
    fontSize: 13,
    color: '#CBD5E1',
    lineHeight: 19,
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    padding: 16,
    paddingBottom: 24,
  },
  installBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#CCFBF1',
    borderWidth: 1,
    borderColor: '#5EEAD4',
    borderRadius: 16,
    padding: 12,
    marginBottom: 12,
  },
  installIconBox: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: '#5EEAD4',
    alignItems: 'center',
    justifyContent: 'center',
  },
  installTitle: {
    fontSize: 13.5,
    fontWeight: '800',
    color: '#0F172A',
  },
  installSub: {
    fontSize: 11.5,
    color: '#115E59',
    marginTop: 1,
  },
  card: {
    backgroundColor: Colors.surface,
    borderRadius: 18,
    padding: 15,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: Colors.border,
    ...Shadows.card,
  },
  cardHighlight: {
    borderColor: '#93C5FD',
    backgroundColor: '#F8FBFF',
  },
  cardTopRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
  },
  iconBox: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  titleLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
    marginBottom: 4,
  },
  cardTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: Colors.ink,
  },
  hotBadge: {
    backgroundColor: '#2563EB',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
  },
  hotBadgeText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  cardSub: {
    fontSize: 12.5,
    color: Colors.inkSecondary,
    lineHeight: 18,
  },
  cardFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 11,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: Colors.border,
    gap: 8,
  },
  tagsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 5,
    flex: 1,
  },
  tagPill: {
    backgroundColor: Colors.surfaceMuted,
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 6,
  },
  tagText: {
    fontSize: 10.5,
    fontWeight: '600',
    color: Colors.inkSecondary,
  },
  ctaWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  ctaText: {
    fontSize: 12,
    fontWeight: '700',
    color: Colors.primary,
  },
  reopenHint: {
    textAlign: 'center',
    fontSize: 11.5,
    color: Colors.inkMuted,
    marginTop: 4,
  },
  footer: {
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 22,
    backgroundColor: Colors.surface,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: Colors.border,
  },
  startBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: Colors.primary,
    paddingVertical: 14,
    borderRadius: 14,
  },
  startBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
  },
});
