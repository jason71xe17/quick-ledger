import React from 'react';
import {
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { Colors, Shadows } from '../theme';
import {
  FONT_SCALE_OPTIONS,
  FontScalePreset,
  useFontScale,
} from '../utils/fontScale';

interface FontSizeModalProps {
  visible: boolean;
  onClose: () => void;
}

/**
 * 首頁頂部「Aa」快捷按鈕開啟的長輩友善字體設定彈窗（附即時範例預覽）
 */
export const FontSizeModal: React.FC<FontSizeModalProps> = ({
  visible,
  onClose,
}) => {
  const { preset, setPreset } = useFontScale();
  const currentOpt =
    FONT_SCALE_OPTIONS.find((o) => o.key === preset) ?? FONT_SCALE_OPTIONS[0];

  const handlePick = (next: FontScalePreset) => {
    Haptics.selectionAsync();
    setPreset(next);
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
    >
      <View style={styles.backdrop}>
        <View style={styles.modalCard}>
          <View style={styles.modalHeader}>
            <View style={styles.titleWrap}>
              <View style={styles.aaIconBox}>
                <Text style={styles.aaIconText}>Aa</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.modalTitle}>字體大小（長輩友善）</Text>
                <Text style={styles.modalSub}>
                  點選立即放大全站文字，系統會自動記住您的偏好
                </Text>
              </View>
            </View>
            <Pressable onPress={onClose} hitSlop={10}>
              <Ionicons name="close" size={22} color={Colors.inkMuted} />
            </Pressable>
          </View>

          {/* Live Preview Card */}
          <View style={styles.previewBox}>
            <Text style={styles.previewTag}>即時閱讀效果預覽</Text>
            <View style={styles.previewTxRow}>
              <View style={{ flex: 1 }}>
                <Text
                  style={[
                    styles.previewTxTitle,
                    Platform.OS !== 'web' && {
                      fontSize: currentOpt.previewSize,
                    },
                  ]}
                >
                  牛肉麵晚餐（餐飲）
                </Text>
                <Text
                  style={[
                    styles.previewTxSub,
                    Platform.OS !== 'web' && {
                      fontSize: Math.round(currentOpt.previewSize * 0.82),
                    },
                  ]}
                >
                  今日 18:30 · 已自動歸類
                </Text>
              </View>
              <Text
                style={[
                  styles.previewTxAmt,
                  Platform.OS !== 'web' && {
                    fontSize: Math.round(currentOpt.previewSize * 1.08),
                  },
                ]}
              >
                -NT$ 180
              </Text>
            </View>
          </View>

          {/* 3 Big Tappable Presets */}
          <View style={styles.optionsCol}>
            {FONT_SCALE_OPTIONS.map((opt) => {
              const active = preset === opt.key;
              return (
                <Pressable
                  key={opt.key}
                  style={({ pressed }) => [
                    styles.optionRow,
                    active && styles.optionRowActive,
                    pressed && { opacity: 0.82 },
                  ]}
                  onPress={() => handlePick(opt.key)}
                >
                  <View style={{ flex: 1 }}>
                    <View style={styles.optionTitleLine}>
                      <Text
                        style={[
                          styles.optionTitle,
                          active && styles.optionTitleActive,
                        ]}
                      >
                        {opt.label}
                      </Text>
                      <View
                        style={[
                          styles.badgePill,
                          active && styles.badgePillActive,
                        ]}
                      >
                        <Text
                          style={[
                            styles.badgeText,
                            active && styles.badgeTextActive,
                          ]}
                        >
                          {opt.badge}
                        </Text>
                      </View>
                    </View>
                    <Text style={styles.optionDesc}>{opt.desc}</Text>
                  </View>
                  <Ionicons
                    name={active ? 'checkmark-circle' : 'ellipse-outline'}
                    size={22}
                    color={active ? Colors.primary : Colors.inkMuted}
                  />
                </Pressable>
              );
            })}
          </View>

          <Pressable
            style={({ pressed }) => [
              styles.doneBtn,
              pressed && { opacity: 0.88 },
            ]}
            onPress={() => {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              onClose();
            }}
          >
            <Text style={styles.doneBtnText}>完成</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
};

/**
 * 報表／設定頁內的「字體大小與長輩模式」一鍵切換卡片
 */
export const FontSizeSettingsCard: React.FC = () => {
  const { preset, setPreset } = useFontScale();

  return (
    <View style={styles.settingsCard}>
      <View style={styles.settingsHeader}>
        <View style={styles.aaSmallBox}>
          <Text style={styles.aaSmallText}>Aa</Text>
        </View>
        <View style={{ flex: 1 }}>
          <Text style={styles.settingsTitle}>字體大小（長輩友善模式）</Text>
          <Text style={styles.settingsSub}>
            覺得字太小？一點切換「較大」或「長輩特大」更清晰好讀
          </Text>
        </View>
      </View>

      <View style={styles.segRow}>
        {FONT_SCALE_OPTIONS.map((opt) => {
          const active = preset === opt.key;
          return (
            <Pressable
              key={opt.key}
              style={({ pressed }) => [
                styles.segBtn,
                active && styles.segBtnActive,
                pressed && { opacity: 0.82 },
              ]}
              onPress={() => {
                Haptics.selectionAsync();
                setPreset(opt.key);
              }}
            >
              <Text
                style={[styles.segBtnLabel, active && styles.segBtnLabelActive]}
                numberOfLines={1}
              >
                {opt.label}
              </Text>
              <Text
                style={[styles.segBtnSub, active && styles.segBtnSubActive]}
              >
                {opt.badge}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.54)',
    justifyContent: 'center',
    padding: 18,
  },
  modalCard: {
    backgroundColor: Colors.surface,
    borderRadius: 22,
    padding: 18,
    ...Shadows.floating,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 10,
    marginBottom: 14,
  },
  titleWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
  },
  aaIconBox: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: Colors.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  aaIconText: {
    fontSize: 17,
    fontWeight: '800',
    color: Colors.primaryDark,
  },
  modalTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: Colors.ink,
  },
  modalSub: {
    fontSize: 12,
    color: Colors.inkSecondary,
    marginTop: 2,
    lineHeight: 17,
  },
  previewBox: {
    backgroundColor: Colors.surfaceMuted,
    borderRadius: 14,
    padding: 12,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  previewTag: {
    fontSize: 11,
    fontWeight: '700',
    color: Colors.inkMuted,
    marginBottom: 6,
  },
  previewTxRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  previewTxTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: Colors.ink,
  },
  previewTxSub: {
    fontSize: 12,
    color: Colors.inkSecondary,
    marginTop: 2,
  },
  previewTxAmt: {
    fontSize: 16,
    fontWeight: '800',
    color: Colors.ink,
    fontVariant: ['tabular-nums'],
  },
  optionsCol: {
    gap: 8,
    marginBottom: 14,
  },
  optionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 12,
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: Colors.border,
    backgroundColor: Colors.surface,
  },
  optionRowActive: {
    borderColor: Colors.primary,
    backgroundColor: '#F0FDFA',
  },
  optionTitleLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    marginBottom: 3,
  },
  optionTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: Colors.ink,
  },
  optionTitleActive: {
    color: Colors.primaryDark,
  },
  badgePill: {
    backgroundColor: Colors.surfaceMuted,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
  },
  badgePillActive: {
    backgroundColor: Colors.primary,
  },
  badgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: Colors.inkSecondary,
  },
  badgeTextActive: {
    color: '#FFFFFF',
  },
  optionDesc: {
    fontSize: 12,
    color: Colors.inkSecondary,
    lineHeight: 17,
  },
  doneBtn: {
    backgroundColor: Colors.primary,
    paddingVertical: 13,
    borderRadius: 13,
    alignItems: 'center',
  },
  doneBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
  // Embedded Settings Card in StatsTab
  settingsCard: {
    backgroundColor: Colors.surface,
    borderRadius: 18,
    padding: 16,
    marginBottom: 14,
    ...Shadows.card,
  },
  settingsHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: 12,
  },
  aaSmallBox: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: Colors.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  aaSmallText: {
    fontSize: 15,
    fontWeight: '800',
    color: Colors.primaryDark,
  },
  settingsTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: Colors.ink,
  },
  settingsSub: {
    fontSize: 12,
    color: Colors.inkSecondary,
    marginTop: 2,
    lineHeight: 17,
  },
  segRow: {
    flexDirection: 'row',
    gap: 8,
  },
  segBtn: {
    flex: 1,
    paddingVertical: 10,
    paddingHorizontal: 6,
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: Colors.border,
    backgroundColor: Colors.surfaceMuted,
    alignItems: 'center',
  },
  segBtnActive: {
    borderColor: Colors.primary,
    backgroundColor: Colors.primary,
  },
  segBtnLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: Colors.ink,
  },
  segBtnLabelActive: {
    color: '#FFFFFF',
  },
  segBtnSub: {
    fontSize: 11,
    color: Colors.inkMuted,
    marginTop: 2,
  },
  segBtnSubActive: {
    color: '#CCFBF1',
    fontWeight: '700',
  },
});
