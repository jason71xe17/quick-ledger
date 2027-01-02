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
  isSignedIn?: boolean;
  automationActiveCount?: number;
  onPressInstallPwa?: () => void;
}

interface FeatureItem {
  id: GuideActionTarget;
  icon: keyof typeof Ionicons.glyphMap;
  iconColor: string;
  iconBg: string;
  title: string;
  subtitle: string;
  bullets?: Array<{ emoji: string; label: string; action: string }>;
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
    title: '① 一句話＆3 秒極速記帳',
    subtitle:
      '打字或口說「7-11 拿鐵 55」、「12月10號牛肉麵 180」，自動拆金額、分類與跨年日期。',
    tags: ['自動分類', '口語補記舊帳', '快捷金額鍵'],
    cta: '開始秒記',
  },
  {
    id: 'siri',
    icon: 'mic',
    iconColor: '#2563EB',
    iconBg: '#DBEAFE',
    title: '② 3 種免開 App 自動記帳（依習慣挑！）',
    subtitle: '全部在背景自動入帳＋10 分鐘同金額去重，完全不重複記：',
    bullets: [
      { emoji: '💵', label: '現金／忘記補記', action: '喊「嘿 Siri，秒記」（5 秒安裝）' },
      { emoji: '🛒', label: 'LINE Pay 綁卡／網購', action: '裝「秒記 銀行信」（5 秒安裝）' },
      { emoji: '💳', label: '超商／全聯嗶手機', action: 'Apple Pay 自動記（附中／英教學）' },
    ],
    tags: ['5 秒一鍵安裝', '10 分鐘去重', '中/英 iOS 對照'],
    cta: '去設定自動記帳',
    highlight: true,
  },
  {
    id: 'subscriptions',
    icon: 'repeat',
    iconColor: '#4F46E5',
    iconBg: '#E0E7FF',
    title: '③ 訂閱、房貸、定投＆固定收入',
    subtitle:
      '集中管理訂閱、各類貸款（寬限期、多段升降息重算）、定期定額（雙向查標的＆即時市價試算整股實扣與損益），以及房租／車位固定收入與解約結算。',
    tags: ['多段升降息', '定投即時市價', '房租＆解約結算'],
    cta: '看固定計畫',
  },
  {
    id: 'dividends',
    icon: 'trending-up',
    iconColor: '#059669',
    iconBg: '#D1FAE5',
    title: '④ 台股配息試算＆報表明細',
    subtitle:
      '輸入股數自動扣除匯費與 2.11% 二代健保、一鍵記收入；報表點分類可展開明細並支援載具 CSV。',
    tags: ['2.11% 二代健保', '分類展開明細', '載具 CSV'],
    cta: '試算股息',
  },
  {
    id: 'cloud',
    icon: 'cloud-done',
    iconColor: '#0284C7',
    iconBg: '#E0F2FE',
    title: '⑤ 離線秒記＋跨手機雲端同步',
    subtitle:
      '免登入也能離線用；登入後資料獨立隔離不外洩。喊完 Siri 或想抓新版，點首頁右上角 🔄 即可同步！',
    tags: ['免登入可用', '點 🔄 立即同步', '獨立加密隔離'],
    cta: '登入／查看雲端',
  },
];

export const FeatureGuideModal: React.FC<FeatureGuideModalProps> = ({
  visible,
  onClose,
  onNavigateTarget,
  canShowInstall = false,
  isSignedIn = false,
  automationActiveCount = 0,
  onPressInstallPwa,
}) => {
  const handleSelect = (target: GuideActionTarget) => {
    Haptics.selectionAsync();
    onNavigateTarget(target);
  };

  const pwaDone = !canShowInstall;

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
            照這 3 步快速起手，或直接點下方卡片體驗各項功能：
          </Text>
        </View>

        <ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
        >
          {/* Dynamic 3-Step Quick Start Checklist */}
          <View style={styles.checklistCard}>
            <Text style={styles.checklistTitle}>新手 3 步起手式（最順順序）</Text>

            {/* Step 1: Add to Home Screen */}
            <Pressable
              style={({ pressed }) => [
                styles.checkRow,
                !pwaDone && pressed && { opacity: 0.78 },
              ]}
              onPress={() => {
                if (!pwaDone && onPressInstallPwa) {
                  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                  onPressInstallPwa();
                }
              }}
              disabled={pwaDone}
            >
              <View
                style={[styles.checkNum, pwaDone && styles.checkNumDone]}
              >
                {pwaDone ? (
                  <Ionicons name="checkmark" size={13} color="#FFFFFF" />
                ) : (
                  <Text style={styles.checkNumText}>1</Text>
                )}
              </View>
              <View style={{ flex: 1 }}>
                <Text
                  style={[styles.checkLabel, pwaDone && styles.checkLabelDone]}
                >
                  加入手機主畫面（像原生 App 秒開）
                </Text>
              </View>
              {pwaDone ? (
                <Text style={styles.checkDoneBadge}>已完成</Text>
              ) : (
                <View style={styles.checkActionPill}>
                  <Text style={styles.checkActionText}>去加入 →</Text>
                </View>
              )}
            </Pressable>

            {/* Step 2: Sign in Cloud */}
            <Pressable
              style={({ pressed }) => [
                styles.checkRow,
                pressed && { opacity: 0.78 },
              ]}
              onPress={() => handleSelect('cloud')}
            >
              <View
                style={[styles.checkNum, isSignedIn && styles.checkNumDone]}
              >
                {isSignedIn ? (
                  <Ionicons name="checkmark" size={13} color="#FFFFFF" />
                ) : (
                  <Text style={styles.checkNumText}>2</Text>
                )}
              </View>
              <View style={{ flex: 1 }}>
                <Text
                  style={[
                    styles.checkLabel,
                    isSignedIn && styles.checkLabelDone,
                  ]}
                >
                  登入雲端帳號（解鎖同步與自動記帳）
                </Text>
              </View>
              {isSignedIn ? (
                <Text style={styles.checkDoneBadge}>已連線</Text>
              ) : (
                <View style={styles.checkActionPill}>
                  <Text style={styles.checkActionText}>10 秒註冊 →</Text>
                </View>
              )}
            </Pressable>

            {/* Step 3: Enable Auto Capture */}
            <Pressable
              style={({ pressed }) => [
                styles.checkRow,
                styles.checkRowLast,
                pressed && { opacity: 0.78 },
              ]}
              onPress={() => handleSelect('siri')}
            >
              <View
                style={[
                  styles.checkNum,
                  automationActiveCount > 0 && styles.checkNumDone,
                ]}
              >
                {automationActiveCount > 0 ? (
                  <Ionicons name="checkmark" size={13} color="#FFFFFF" />
                ) : (
                  <Text style={styles.checkNumText}>3</Text>
                )}
              </View>
              <View style={{ flex: 1 }}>
                <Text
                  style={[
                    styles.checkLabel,
                    automationActiveCount > 0 && styles.checkLabelDone,
                  ]}
                >
                  挑選 Siri／銀行信／Apple Pay 自動記帳
                </Text>
              </View>
              {automationActiveCount > 0 ? (
                <Text style={styles.checkDoneBadge}>
                  已啟用 {automationActiveCount}/3 ›
                </Text>
              ) : (
                <View style={styles.checkActionPillPrimary}>
                  <Text style={styles.checkActionTextPrimary}>去設定 →</Text>
                </View>
              )}
            </Pressable>
          </View>

          {/* 5 Highlight Feature Cards */}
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

              {item.bullets ? (
                <View style={styles.bulletsBox}>
                  {item.bullets.map((b) => (
                    <View key={b.label} style={styles.bulletRow}>
                      <Text style={styles.bulletEmoji}>{b.emoji}</Text>
                      <Text style={styles.bulletText}>
                        <Text style={styles.bulletLabel}>{b.label}</Text> →{' '}
                        {b.action}
                      </Text>
                    </View>
                  ))}
                </View>
              ) : null}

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
            隨時可點首頁「Aa」切換長輩特大字體、「? 導覽」重看，或點「🔄」立即同步與更新。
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
    paddingBottom: 16,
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
    fontSize: 21,
    fontWeight: '800',
    color: '#FFFFFF',
    marginBottom: 3,
  },
  heroSub: {
    fontSize: 12.5,
    color: '#CBD5E1',
    lineHeight: 18,
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    padding: 16,
    paddingBottom: 24,
  },
  checklistCard: {
    backgroundColor: Colors.surface,
    borderRadius: 18,
    padding: 14,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: '#99F6E4',
    ...Shadows.card,
  },
  checklistTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: Colors.primaryDark,
    marginBottom: 10,
  },
  checkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: Colors.border,
  },
  checkRowLast: {
    borderBottomWidth: 0,
    paddingBottom: 2,
  },
  checkNum: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: Colors.surfaceMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkNumDone: {
    backgroundColor: Colors.success,
  },
  checkNumText: {
    fontSize: 11.5,
    fontWeight: '800',
    color: Colors.inkSecondary,
  },
  checkLabel: {
    fontSize: 12.5,
    fontWeight: '700',
    color: Colors.ink,
  },
  checkLabelDone: {
    color: Colors.inkMuted,
  },
  checkDoneBadge: {
    fontSize: 11.5,
    fontWeight: '700',
    color: Colors.success,
  },
  checkActionPill: {
    backgroundColor: Colors.primaryLight,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
  },
  checkActionText: {
    fontSize: 11,
    fontWeight: '700',
    color: Colors.primaryDark,
  },
  checkActionPillPrimary: {
    backgroundColor: Colors.primary,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
  },
  checkActionTextPrimary: {
    fontSize: 11,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  card: {
    backgroundColor: Colors.surface,
    borderRadius: 18,
    padding: 14,
    marginBottom: 11,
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
    gap: 11,
  },
  iconBox: {
    width: 38,
    height: 38,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  titleLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
    marginBottom: 3,
  },
  cardTitle: {
    fontSize: 14.5,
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
    lineHeight: 17.5,
  },
  bulletsBox: {
    marginTop: 9,
    backgroundColor: '#EFF6FF',
    borderRadius: 11,
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 5,
  },
  bulletRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  bulletEmoji: {
    fontSize: 13,
  },
  bulletText: {
    flex: 1,
    fontSize: 12,
    color: Colors.ink,
    lineHeight: 17,
  },
  bulletLabel: {
    fontWeight: '800',
    color: '#1E40AF',
  },
  cardFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 10,
    paddingTop: 9,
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
    paddingVertical: 2.5,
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
