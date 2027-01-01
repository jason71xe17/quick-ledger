import React from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { Colors, Shadows } from '../theme';

interface InstallPwaModalProps {
  visible: boolean;
  isIOS: boolean;
  isInAppBrowser: boolean;
  onClose: () => void;
}

export const InstallPwaModal: React.FC<InstallPwaModalProps> = ({
  visible,
  isIOS,
  isInAppBrowser,
  onClose,
}) => {
  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
    >
      <View style={styles.overlay}>
        <View style={styles.card}>
          <View style={styles.headerRow}>
            <View style={styles.iconCircle}>
              <Ionicons name="phone-portrait-outline" size={20} color="#0F766E" />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.title}>加入手機主畫面</Text>
              <Text style={styles.subtitle}>
                像原生 App 一樣全螢幕秒開、無網址列、離線也能記帳！
              </Text>
            </View>
            <Pressable
              onPress={() => {
                Haptics.selectionAsync();
                onClose();
              }}
              hitSlop={10}
            >
              <Ionicons name="close" size={22} color={Colors.inkSecondary} />
            </Pressable>
          </View>

          {isInAppBrowser ? (
            <View style={styles.warnBox}>
              <Ionicons name="alert-circle-outline" size={18} color="#B45309" />
              <Text style={styles.warnText}>
                偵測到你正在 LINE／IG／FB 內建瀏覽器中開啟，請先點角落的「以 Safari / 瀏覽器開啟」，才能加入主畫面喔！
              </Text>
            </View>
          ) : null}

          {isIOS ? (
            <View style={styles.stepsBox}>
              <View style={styles.stepRow}>
                <View style={styles.stepNum}>
                  <Text style={styles.stepNumText}>1</Text>
                </View>
                <Text style={styles.stepText}>
                  點 Safari 底部工具列中間的{' '}
                  <Text style={styles.bold}>分享按鈕</Text>（方框向上箭頭{' '}
                  <Ionicons name="share-outline" size={14} color={Colors.primary} />
                  ）
                </Text>
              </View>
              <View style={styles.stepRow}>
                <View style={styles.stepNum}>
                  <Text style={styles.stepNumText}>2</Text>
                </View>
                <Text style={styles.stepText}>
                  往下滑點選 <Text style={styles.bold}>「加入主畫面」</Text>
                  （Add to Home Screen）
                </Text>
              </View>
              <View style={styles.stepRow}>
                <View style={styles.stepNum}>
                  <Text style={styles.stepNumText}>3</Text>
                </View>
                <Text style={styles.stepText}>
                  點右上角 <Text style={styles.bold}>「新增」</Text>，桌面就會出現「秒記」App 圖示！
                </Text>
              </View>
            </View>
          ) : (
            <View style={styles.stepsBox}>
              <View style={styles.stepRow}>
                <View style={styles.stepNum}>
                  <Text style={styles.stepNumText}>1</Text>
                </View>
                <Text style={styles.stepText}>
                  點瀏覽器右上角 <Text style={styles.bold}>「⋮」選單</Text>
                </Text>
              </View>
              <View style={styles.stepRow}>
                <View style={styles.stepNum}>
                  <Text style={styles.stepNumText}>2</Text>
                </View>
                <Text style={styles.stepText}>
                  選擇 <Text style={styles.bold}>「安裝應用程式」</Text> 或{' '}
                  <Text style={styles.bold}>「加到主畫面」</Text>
                </Text>
              </View>
              <View style={styles.stepRow}>
                <View style={styles.stepNum}>
                  <Text style={styles.stepNumText}>3</Text>
                </View>
                <Text style={styles.stepText}>
                  按下確認後，即可像一般 App 一樣從桌面直接開啟！
                </Text>
              </View>
            </View>
          )}

          <Pressable
            style={({ pressed }) => [styles.okBtn, pressed && { opacity: 0.85 }]}
            onPress={() => {
              Haptics.selectionAsync();
              onClose();
            }}
          >
            <Text style={styles.okBtnText}>我知道了</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.58)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
  },
  card: {
    width: '100%',
    maxWidth: 380,
    backgroundColor: Colors.surface,
    borderRadius: 22,
    padding: 18,
    ...Shadows.floating,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    marginBottom: 14,
  },
  iconCircle: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: Colors.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    fontSize: 17,
    fontWeight: '800',
    color: Colors.ink,
  },
  subtitle: {
    fontSize: 12,
    color: Colors.inkSecondary,
    marginTop: 2,
    lineHeight: 17,
  },
  warnBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    backgroundColor: '#FEF3C7',
    borderRadius: 12,
    padding: 10,
    marginBottom: 12,
  },
  warnText: {
    flex: 1,
    fontSize: 12,
    color: '#92400E',
    lineHeight: 17,
    fontWeight: '600',
  },
  stepsBox: {
    backgroundColor: Colors.background,
    borderRadius: 14,
    padding: 12,
    gap: 10,
    marginBottom: 14,
  },
  stepRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
  },
  stepNum: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: Colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  stepNumText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '800',
  },
  stepText: {
    flex: 1,
    fontSize: 13,
    color: Colors.ink,
    lineHeight: 19,
  },
  bold: {
    fontWeight: '800',
    color: Colors.primaryDark,
  },
  okBtn: {
    backgroundColor: Colors.primary,
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: 'center',
  },
  okBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
  },
});
