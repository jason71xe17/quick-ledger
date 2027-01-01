import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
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
import {
  SUBSCRIPTION_COLORS,
  SUBSCRIPTION_PRESETS,
} from '../constants/categories';
import {
  addSubscription,
  deleteSubscription,
  getAllSubscriptions,
  logSubscriptionCharge,
  toggleSubscriptionActive,
  updateSubscription,
} from '../db/database';
import { Colors, Shadows, formatCurrency } from '../theme';
import { BillingCycle, Subscription, SubscriptionPreset } from '../types';
import { DcaSection } from './DcaSection';
import { FixedIncomeSection } from './FixedIncomeSection';
import { LoansSection } from './LoansSection';
import {
  addDaysToToday,
  advanceBillingDate,
  getDaysUntil,
  getLocalDateString,
  isValidDateString,
} from '../utils/date';

interface SubscriptionsTabProps {
  dataVersion: number;
  onDataChanged: () => void;
}

export const SubscriptionsTab: React.FC<SubscriptionsTabProps> = ({
  dataVersion,
  onDataChanged,
}) => {
  const [segment, setSegment] = useState<'subs' | 'loans' | 'dca' | 'income'>(
    'subs'
  );
  const [subscriptions, setSubscriptions] = useState<Subscription[]>([]);
  const [modalVisible, setModalVisible] = useState(false);
  const [editingSub, setEditingSub] = useState<Subscription | null>(null);

  // Form fields
  const [name, setName] = useState('');
  const [amountText, setAmountText] = useState('');
  const [cycle, setCycle] = useState<BillingCycle>('monthly');
  const [nextDate, setNextDate] = useState(addDaysToToday(7));
  const [color, setColor] = useState(SUBSCRIPTION_COLORS[0]);
  const [note, setNote] = useState('');

  const loadData = useCallback(async () => {
    const subs = await getAllSubscriptions();
    setSubscriptions(subs);
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData, dataVersion]);

  const summary = useMemo(() => {
    const active = subscriptions.filter((s) => s.is_active === 1);
    const monthlyTotal = active.reduce(
      (acc, s) => acc + (s.cycle === 'yearly' ? s.amount / 12 : s.amount),
      0
    );
    const dueSoonCount = active.filter((s) => getDaysUntil(s.next_billing_date) <= 7).length;
    return {
      activeCount: active.length,
      monthlyTotal,
      yearlyTotal: monthlyTotal * 12,
      dueSoonCount,
    };
  }, [subscriptions]);

  const openAddModal = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setEditingSub(null);
    setName('');
    setAmountText('');
    setCycle('monthly');
    setNextDate(addDaysToToday(7));
    setColor(SUBSCRIPTION_COLORS[0]);
    setNote('');
    setModalVisible(true);
  };

  const openEditModal = (sub: Subscription) => {
    Haptics.selectionAsync();
    setEditingSub(sub);
    setName(sub.name);
    setAmountText(String(sub.amount));
    setCycle(sub.cycle);
    setNextDate(sub.next_billing_date);
    setColor(sub.color);
    setNote(sub.note);
    setModalVisible(true);
  };

  const applyPreset = (preset: SubscriptionPreset) => {
    Haptics.selectionAsync();
    setName(preset.name);
    setAmountText(String(preset.amount));
    setCycle(preset.cycle);
    setColor(preset.color);
  };

  const handleSave = async () => {
    if (!name.trim()) {
      Alert.alert('請輸入服務名稱', '例如：iCloud+、Spotify、Netflix');
      return;
    }
    const parsedAmount = Number(amountText);
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      Alert.alert('請輸入有效金額', '金額需大於 0');
      return;
    }
    if (!isValidDateString(nextDate.trim())) {
      Alert.alert('日期格式錯誤', '請輸入 YYYY-MM-DD，例如 2027-01-15');
      return;
    }

    try {
      if (editingSub) {
        await updateSubscription(editingSub.id, {
          name,
          amount: parsedAmount,
          cycle,
          next_billing_date: nextDate.trim(),
          color,
          note,
        });
      } else {
        await addSubscription({
          name,
          amount: parsedAmount,
          cycle,
          next_billing_date: nextDate.trim(),
          color,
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

  const handleToggleActive = async (sub: Subscription, val: boolean) => {
    Haptics.selectionAsync();
    await toggleSubscriptionActive(sub.id, val);
    onDataChanged();
  };

  const handleLogCharge = (sub: Subscription) => {
    const nextBilling = advanceBillingDate(sub.next_billing_date, sub.cycle);
    Alert.alert(
      '計入今日支出？',
      `將新增一筆「${sub.name} ${formatCurrency(sub.amount)}」到記帳紀錄，並把下次扣款日自動順延至 ${nextBilling}。`,
      [
        { text: '取消', style: 'cancel' },
        {
          text: '確定入帳',
          onPress: async () => {
            await logSubscriptionCharge(sub);
            await Haptics.notificationAsync(
              Haptics.NotificationFeedbackType.Success
            );
            onDataChanged();
          },
        },
      ]
    );
  };

  const handleDelete = (sub: Subscription) => {
    Alert.alert('刪除訂閱？', `確定要移除「${sub.name}」嗎？`, [
      { text: '取消', style: 'cancel' },
      {
        text: '刪除',
        style: 'destructive',
        onPress: async () => {
          await deleteSubscription(sub.id);
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
          onDataChanged();
        },
      },
    ]);
  };

  const renderDueBadge = (dateStr: string, isActive: boolean) => {
    if (!isActive) {
      return (
        <View style={[styles.dueBadge, { backgroundColor: Colors.surfaceMuted }]}>
          <Text style={[styles.dueBadgeText, { color: Colors.inkMuted }]}>已暫停</Text>
        </View>
      );
    }
    const days = getDaysUntil(dateStr);
    if (days < 0) {
      return (
        <View style={[styles.dueBadge, { backgroundColor: Colors.dangerLight }]}>
          <Text style={[styles.dueBadgeText, { color: Colors.danger }]}>
            已過 {Math.abs(days)} 天
          </Text>
        </View>
      );
    }
    if (days === 0) {
      return (
        <View style={[styles.dueBadge, { backgroundColor: Colors.dangerLight }]}>
          <Text style={[styles.dueBadgeText, { color: Colors.danger }]}>今天扣款</Text>
        </View>
      );
    }
    if (days <= 7) {
      return (
        <View style={[styles.dueBadge, { backgroundColor: Colors.warningLight }]}>
          <Text style={[styles.dueBadgeText, { color: Colors.warning }]}>
            剩 {days} 天
          </Text>
        </View>
      );
    }
    return (
      <View style={[styles.dueBadge, { backgroundColor: Colors.surfaceMuted }]}>
        <Text style={[styles.dueBadgeText, { color: Colors.inkSecondary }]}>
          剩 {days} 天
        </Text>
      </View>
    );
  };

  return (
    <View style={styles.flex}>
      <ScrollView
        style={styles.container}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
      >
        {/* Top Segmented Control: Subscriptions vs Loans vs DCA vs Fixed Income */}
        <View style={styles.segmentWrap}>
          <Pressable
            style={[
              styles.segmentBtn,
              segment === 'subs' && styles.segmentBtnActive,
            ]}
            onPress={() => {
              Haptics.selectionAsync();
              setSegment('subs');
            }}
          >
            <Ionicons
              name="repeat-outline"
              size={14}
              color={segment === 'subs' ? Colors.primary : Colors.inkSecondary}
            />
            <Text
              style={[
                styles.segmentText,
                segment === 'subs' && styles.segmentTextActive,
              ]}
              numberOfLines={1}
            >
              訂閱
            </Text>
          </Pressable>
          <Pressable
            style={[
              styles.segmentBtn,
              segment === 'loans' && styles.segmentBtnActive,
            ]}
            onPress={() => {
              Haptics.selectionAsync();
              setSegment('loans');
            }}
          >
            <Ionicons
              name="business-outline"
              size={14}
              color={segment === 'loans' ? Colors.primary : Colors.inkSecondary}
            />
            <Text
              style={[
                styles.segmentText,
                segment === 'loans' && styles.segmentTextActive,
              ]}
              numberOfLines={1}
            >
              貸款
            </Text>
          </Pressable>
          <Pressable
            style={[
              styles.segmentBtn,
              segment === 'dca' && styles.segmentBtnActive,
            ]}
            onPress={() => {
              Haptics.selectionAsync();
              setSegment('dca');
            }}
          >
            <Ionicons
              name="pie-chart-outline"
              size={14}
              color={segment === 'dca' ? Colors.primary : Colors.inkSecondary}
            />
            <Text
              style={[
                styles.segmentText,
                segment === 'dca' && styles.segmentTextActive,
              ]}
              numberOfLines={1}
            >
              定期定額
            </Text>
          </Pressable>
          <Pressable
            style={[
              styles.segmentBtn,
              segment === 'income' && styles.segmentBtnActive,
            ]}
            onPress={() => {
              Haptics.selectionAsync();
              setSegment('income');
            }}
          >
            <Ionicons
              name="cash-outline"
              size={14}
              color={segment === 'income' ? Colors.primary : Colors.inkSecondary}
            />
            <Text
              style={[
                styles.segmentText,
                segment === 'income' && styles.segmentTextActive,
              ]}
              numberOfLines={1}
            >
              固定收入
            </Text>
          </Pressable>
        </View>

        {segment === 'loans' ? (
          <LoansSection
            dataVersion={dataVersion}
            onDataChanged={onDataChanged}
          />
        ) : segment === 'dca' ? (
          <DcaSection
            dataVersion={dataVersion}
            onDataChanged={onDataChanged}
          />
        ) : segment === 'income' ? (
          <FixedIncomeSection
            dataVersion={dataVersion}
            onDataChanged={onDataChanged}
          />
        ) : (
          <>
        {/* Summary Hero Card */}
        <View style={styles.heroCard}>
          <View style={styles.heroHeaderRow}>
            <View>
              <Text style={styles.heroLabel}>每月固定訂閱（含年繳均攤）</Text>
              <Text style={styles.heroAmount}>
                {formatCurrency(summary.monthlyTotal)}
                <Text style={styles.heroUnit}> / 月</Text>
              </Text>
            </View>
            <Pressable style={styles.addBtn} onPress={openAddModal}>
              <Ionicons name="add" size={18} color="#0F172A" />
              <Text style={styles.addBtnText}>新增</Text>
            </Pressable>
          </View>

          <View style={styles.heroStatsRow}>
            <View style={styles.heroChip}>
              <Text style={styles.heroChipLabel}>年化總計</Text>
              <Text style={styles.heroChipValue}>
                {formatCurrency(summary.yearlyTotal)}
              </Text>
            </View>
            <View style={styles.heroChip}>
              <Text style={styles.heroChipLabel}>啟用中</Text>
              <Text style={styles.heroChipValue}>{summary.activeCount} 項</Text>
            </View>
            <View style={styles.heroChip}>
              <Text style={styles.heroChipLabel}>7天內扣款</Text>
              <Text
                style={[
                  styles.heroChipValue,
                  summary.dueSoonCount > 0 && { color: '#FCD34D' },
                ]}
              >
                {summary.dueSoonCount} 項
              </Text>
            </View>
          </View>
        </View>

        {/* Subscription List */}
        {subscriptions.length === 0 ? (
          <View style={styles.emptyCard}>
            <Ionicons name="repeat-outline" size={40} color={Colors.inkMuted} />
            <Text style={styles.emptyTitle}>管理你的所有固定扣款</Text>
            <Text style={styles.emptyDesc}>
              把 iCloud、Spotify、Netflix、AI 訂閱或健身房記在這裡，清楚掌握每個月固定流出的錢。
            </Text>
            <Pressable style={styles.emptyAddBtn} onPress={openAddModal}>
              <Ionicons name="add-circle-outline" size={18} color="#FFFFFF" />
              <Text style={styles.emptyAddBtnText}>新增第一個訂閱</Text>
            </Pressable>
          </View>
        ) : (
          subscriptions.map((sub) => {
            const isActive = sub.is_active === 1;
            return (
              <View
                key={sub.id}
                style={[styles.subCard, !isActive && styles.subCardPaused]}
              >
                <View style={[styles.accentBar, { backgroundColor: sub.color }]} />
                <View style={styles.subCardBody}>
                  <View style={styles.subTopRow}>
                    <View style={styles.subTitleWrap}>
                      <Text style={styles.subName} numberOfLines={1}>
                        {sub.name}
                      </Text>
                      <Text style={styles.subMeta}>
                        下次扣款：{sub.next_billing_date}
                        {sub.note ? ` · ${sub.note}` : ''}
                      </Text>
                    </View>
                    {renderDueBadge(sub.next_billing_date, isActive)}
                  </View>

                  <View style={styles.subPriceRow}>
                    <Text style={styles.subPrice}>
                      {formatCurrency(sub.amount)}
                      <Text style={styles.subCycle}>
                        {' '}
                        / {sub.cycle === 'yearly' ? '年' : '月'}
                      </Text>
                    </Text>
                    {sub.cycle === 'yearly' ? (
                      <Text style={styles.monthlyEquivText}>
                        約 {formatCurrency(sub.amount / 12)}/月
                      </Text>
                    ) : null}
                  </View>

                  <View style={styles.subActionsRow}>
                    <Pressable
                      style={({ pressed }) => [
                        styles.chargeBtn,
                        pressed && styles.chargeBtnPressed,
                      ]}
                      onPress={() => handleLogCharge(sub)}
                    >
                      <Ionicons
                        name="checkmark-done-outline"
                        size={15}
                        color={Colors.primary}
                      />
                      <Text style={styles.chargeBtnText}>計入今日支出</Text>
                    </Pressable>

                    <View style={styles.subRightTools}>
                      <Pressable
                        style={styles.iconBtn}
                        onPress={() => openEditModal(sub)}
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
                        onPress={() => handleDelete(sub)}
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
                        onValueChange={(val) => handleToggleActive(sub, val)}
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
          </>
        )}
      </ScrollView>

      {/* Add / Edit Subscription Modal */}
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
              {editingSub ? '編輯訂閱' : '新增訂閱項目'}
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
            {!editingSub ? (
              <View style={styles.fieldBlock}>
                <Text style={styles.fieldLabel}>常用服務快速帶入</Text>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.presetsRow}
                >
                  {SUBSCRIPTION_PRESETS.map((preset) => (
                    <Pressable
                      key={preset.name}
                      style={styles.presetChip}
                      onPress={() => applyPreset(preset)}
                    >
                      <View
                        style={[
                          styles.presetDot,
                          { backgroundColor: preset.color },
                        ]}
                      />
                      <Text style={styles.presetText}>{preset.name}</Text>
                    </Pressable>
                  ))}
                </ScrollView>
              </View>
            ) : null}

            <View style={styles.fieldBlock}>
              <Text style={styles.fieldLabel}>服務名稱</Text>
              <TextInput
                style={styles.textInput}
                value={name}
                onChangeText={setName}
                placeholder="例：Netflix、Spotify、iCloud+"
                placeholderTextColor={Colors.inkMuted}
              />
            </View>

            <View style={styles.fieldRow}>
              <View style={[styles.fieldBlock, { flex: 1 }]}>
                <Text style={styles.fieldLabel}>金額 (NT$)</Text>
                <TextInput
                  style={styles.textInput}
                  value={amountText}
                  onChangeText={(t) => setAmountText(t.replace(/[^0-9]/g, ''))}
                  placeholder="199"
                  placeholderTextColor={Colors.inkMuted}
                  keyboardType="number-pad"
                />
              </View>

              <View style={[styles.fieldBlock, { flex: 1 }]}>
                <Text style={styles.fieldLabel}>扣款週期</Text>
                <View style={styles.cycleToggle}>
                  <Pressable
                    style={[
                      styles.cycleOption,
                      cycle === 'monthly' && styles.cycleOptionActive,
                    ]}
                    onPress={() => {
                      Haptics.selectionAsync();
                      setCycle('monthly');
                    }}
                  >
                    <Text
                      style={[
                        styles.cycleOptionText,
                        cycle === 'monthly' && styles.cycleOptionTextActive,
                      ]}
                    >
                      每月
                    </Text>
                  </Pressable>
                  <Pressable
                    style={[
                      styles.cycleOption,
                      cycle === 'yearly' && styles.cycleOptionActive,
                    ]}
                    onPress={() => {
                      Haptics.selectionAsync();
                      setCycle('yearly');
                    }}
                  >
                    <Text
                      style={[
                        styles.cycleOptionText,
                        cycle === 'yearly' && styles.cycleOptionTextActive,
                      ]}
                    >
                      每年
                    </Text>
                  </Pressable>
                </View>
              </View>
            </View>

            <View style={styles.fieldBlock}>
              <Text style={styles.fieldLabel}>下次扣款日 (YYYY-MM-DD)</Text>
              <TextInput
                style={styles.textInput}
                value={nextDate}
                onChangeText={setNextDate}
                placeholder="2027-01-15"
                placeholderTextColor={Colors.inkMuted}
              />
              <View style={styles.quickDateRow}>
                {[
                  { label: '今天', val: getLocalDateString() },
                  { label: '7 天後', val: addDaysToToday(7) },
                  { label: '下個月今天', val: advanceBillingDate(getLocalDateString(), 'monthly') },
                ].map((opt) => (
                  <Pressable
                    key={opt.label}
                    style={styles.quickDateChip}
                    onPress={() => {
                      Haptics.selectionAsync();
                      setNextDate(opt.val);
                    }}
                  >
                    <Text style={styles.quickDateText}>{opt.label}</Text>
                  </Pressable>
                ))}
              </View>
            </View>

            <View style={styles.fieldBlock}>
              <Text style={styles.fieldLabel}>標籤顏色</Text>
              <View style={styles.colorRow}>
                {SUBSCRIPTION_COLORS.map((c) => (
                  <Pressable
                    key={c}
                    style={[
                      styles.colorCircle,
                      { backgroundColor: c },
                      color === c && styles.colorCircleActive,
                    ]}
                    onPress={() => {
                      Haptics.selectionAsync();
                      setColor(c);
                    }}
                  >
                    {color === c ? (
                      <Ionicons name="checkmark" size={16} color="#FFFFFF" />
                    ) : null}
                  </Pressable>
                ))}
              </View>
            </View>

            <View style={styles.fieldBlock}>
              <Text style={styles.fieldLabel}>備註（選填）</Text>
              <TextInput
                style={styles.textInput}
                value={note}
                onChangeText={setNote}
                placeholder="例：信用卡自動扣款、家庭方案"
                placeholderTextColor={Colors.inkMuted}
              />
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
};

const styles = StyleSheet.create({
  flex: { flex: 1, minHeight: 0 },
  container: {
    flex: 1,
    minHeight: 0,
    backgroundColor: Colors.background,
  },
  content: {
    padding: 16,
    paddingBottom: 32,
  },
  segmentWrap: {
    flexDirection: 'row',
    backgroundColor: Colors.surfaceMuted,
    borderRadius: 14,
    padding: 4,
    marginBottom: 14,
  },
  segmentBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    paddingVertical: 9,
    paddingHorizontal: 3,
    borderRadius: 10,
  },
  segmentBtnActive: {
    backgroundColor: Colors.surface,
    ...Shadows.card,
  },
  segmentText: {
    fontSize: 12,
    fontWeight: '600',
    color: Colors.inkSecondary,
  },
  segmentTextActive: {
    color: Colors.primary,
    fontWeight: '700',
  },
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
    marginBottom: 16,
  },
  heroLabel: {
    color: '#94A3B8',
    fontSize: 13,
    marginBottom: 4,
  },
  heroAmount: {
    color: '#FFFFFF',
    fontSize: 28,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  heroUnit: {
    fontSize: 15,
    fontWeight: '500',
    color: '#94A3B8',
  },
  addBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#5EEAD4',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
  },
  addBtnText: {
    color: '#0F172A',
    fontSize: 14,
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
    fontSize: 14,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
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
  subCard: {
    flexDirection: 'row',
    backgroundColor: Colors.surface,
    borderRadius: 16,
    marginBottom: 12,
    overflow: 'hidden',
    ...Shadows.card,
  },
  subCardPaused: {
    opacity: 0.65,
  },
  accentBar: {
    width: 5,
  },
  subCardBody: {
    flex: 1,
    padding: 14,
  },
  subTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 8,
  },
  subTitleWrap: {
    flex: 1,
  },
  subName: {
    fontSize: 16,
    fontWeight: '700',
    color: Colors.ink,
  },
  subMeta: {
    fontSize: 12,
    color: Colors.inkSecondary,
    marginTop: 3,
  },
  dueBadge: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
  },
  dueBadgeText: {
    fontSize: 12,
    fontWeight: '700',
  },
  subPriceRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 8,
    marginTop: 10,
    marginBottom: 12,
  },
  subPrice: {
    fontSize: 19,
    fontWeight: '800',
    color: Colors.ink,
    fontVariant: ['tabular-nums'],
  },
  subCycle: {
    fontSize: 13,
    fontWeight: '500',
    color: Colors.inkSecondary,
  },
  monthlyEquivText: {
    fontSize: 12,
    color: Colors.inkMuted,
  },
  subActionsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: Colors.border,
    paddingTop: 10,
  },
  chargeBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: Colors.primaryLight,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 10,
  },
  chargeBtnPressed: {
    opacity: 0.75,
  },
  chargeBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: Colors.primaryDark,
  },
  subRightTools: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  iconBtn: {
    padding: 4,
  },
  modalContainer: {
    flex: 1,
    backgroundColor: Colors.background,
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 18,
    paddingVertical: 14,
    backgroundColor: Colors.surface,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: Colors.border,
  },
  modalCancelText: {
    fontSize: 15,
    color: Colors.inkSecondary,
  },
  modalTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: Colors.ink,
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
    marginBottom: 16,
  },
  fieldRow: {
    flexDirection: 'row',
    gap: 12,
  },
  fieldLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: Colors.inkSecondary,
    marginBottom: 6,
  },
  presetsRow: {
    gap: 8,
    paddingVertical: 2,
  },
  presetChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.border,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
  },
  presetDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  presetText: {
    fontSize: 13,
    fontWeight: '600',
    color: Colors.ink,
  },
  textInput: {
    backgroundColor: Colors.surface,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 15,
    color: Colors.ink,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  cycleToggle: {
    flexDirection: 'row',
    backgroundColor: Colors.surfaceMuted,
    borderRadius: 12,
    padding: 3,
    height: 46,
  },
  cycleOption: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 9,
  },
  cycleOptionActive: {
    backgroundColor: Colors.surface,
    ...Shadows.card,
  },
  cycleOptionText: {
    fontSize: 14,
    fontWeight: '600',
    color: Colors.inkSecondary,
  },
  cycleOptionTextActive: {
    color: Colors.primary,
    fontWeight: '700',
  },
  quickDateRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 8,
  },
  quickDateChip: {
    backgroundColor: Colors.surfaceMuted,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
  },
  quickDateText: {
    fontSize: 12,
    fontWeight: '600',
    color: Colors.inkSecondary,
  },
  colorRow: {
    flexDirection: 'row',
    gap: 10,
    flexWrap: 'wrap',
  },
  colorCircle: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  colorCircleActive: {
    borderWidth: 3,
    borderColor: '#FFFFFF',
    ...Shadows.card,
  },
});
