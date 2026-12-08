import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  RefreshControl,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import { WebView } from 'react-native-webview';
import { apiFetch, formatRupees } from '../api/client';
import { COLORS, SHADOW } from '../theme';

interface Product {
  id: string;
  name: string;
  unit: string;
  pricePaise: number;
  category: string;
  description: string;
}

interface Subscription {
  id: string;
  quantity: number;
  frequency: string;
  weekdays: string;
  startDate: string;
  pausedFrom?: string | null;
  pausedTo?: string | null;
  status: string;
  product: Product;
  overrides: Array<{ date: string; type: string; quantity?: number | null }>;
}

interface WalletTxn {
  id: string;
  type: string;
  direction: 'IN' | 'OUT';
  amountPaise: number;
  description: string;
  createdAt: string;
}

interface Offer {
  id: string;
  title: string;
  description: string;
  type: string;
  valuePaise: number;
  minRechargePaise: number;
}

interface CalendarDay {
  date: string;
  status: string;
  reason?: string | null;
  totalPaise?: number;
}

interface Props {
  user: {
    id: string;
    name: string;
    phone: string;
    address: string;
    deliveryInstructions: string;
    streak?: { currentStreak: number; longestStreak: number; claimedMilestones: string } | null;
  };
  istMeta: {
    todayIST: string;
    orderCutoffTime: string;
    isAfterCutoff: boolean;
    earliestEditableDate: string;
  };
  onLogout: () => void;
  onRefreshUser: () => void;
}

const WEEKDAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const INSTRUCTION_PRESETS = ['Leave at the door', 'Ring the bell', 'Hang bag on the gate'];

function getCategoryIcon(category: string): keyof typeof Ionicons.glyphMap {
  if (category === 'MILK') return 'water';
  if (category === 'GHEE' || category === 'BUTTER') return 'flame';
  return 'nutrition';
}

export function ConsumerApp({ user, istMeta, onLogout, onRefreshUser }: Props) {
  const [tab, setTab] = useState<'HOME' | 'CATALOGUE' | 'CALENDAR' | 'WALLET'>('HOME');
  const [refreshing, setRefreshing] = useState(false);

  const [products, setProducts] = useState<Product[]>([]);
  const [subscriptions, setSubscriptions] = useState<Subscription[]>([]);
  const [calendarDays, setCalendarDays] = useState<CalendarDay[]>([]);
  const [selectedCalDay, setSelectedCalDay] = useState<CalendarDay | null>(null);
  const [wallet, setWallet] = useState<{
    balancePaise: number;
    isLowBalance: boolean;
    daysCovered: number | null;
    transactions: WalletTxn[];
    activeOffers: Offer[];
  } | null>(null);

  // Modals
  const [subModalProduct, setSubModalProduct] = useState<Product | null>(null);
  const [subQty, setSubQty] = useState(1);
  const [subFreq, setSubFreq] = useState<'DAILY' | 'ALTERNATE_DAYS' | 'WEEKDAYS'>('DAILY');
  const [subWeekdays, setSubWeekdays] = useState<number[]>([1, 3, 5]);
  const [subStartDate, setSubStartDate] = useState(istMeta.earliestEditableDate);

  const [pauseModalSub, setPauseModalSub] = useState<Subscription | null>(null);
  const [pauseFrom, setPauseFrom] = useState(istMeta.earliestEditableDate);
  const [pauseTo, setPauseTo] = useState(istMeta.earliestEditableDate);

  const [instructionsText, setInstructionsText] = useState(user.deliveryInstructions);
  const [complaintModal, setComplaintModal] = useState(false);
  const [complaintCategory, setComplaintCategory] = useState<'SPOILT' | 'LEAKED' | 'MISSED_DELIVERY'>('SPOILT');
  const [complaintDesc, setComplaintDesc] = useState('');
  const [complaintPhoto, setComplaintPhoto] = useState<string | undefined>();

  // Razorpay Test Mode state
  const [rechargeAmountRupees, setRechargeAmountRupees] = useState('2000');
  const [rzpCheckout, setRzpCheckout] = useState<{
    razorpayOrderId: string;
    amountPaise: number;
    bonusPaise: number;
    keyId: string;
    mode: string;
    appliedOffer?: { title: string; bonusPaise: number } | null;
  } | null>(null);
  const [rzpMethod, setRzpMethod] = useState<'UPI' | 'CARD'>('UPI');
  const [busy, setBusy] = useState(false);

  const loadAll = useCallback(async () => {
    setRefreshing(true);
    try {
      const [prodRes, subRes, calRes, walRes] = await Promise.all([
        apiFetch<{ products: Product[] }>('/consumer/products'),
        apiFetch<{ subscriptions: Subscription[] }>('/consumer/subscriptions'),
        apiFetch<{ days: CalendarDay[] }>('/consumer/calendar'),
        apiFetch<NonNullable<typeof wallet>>('/consumer/wallet'),
      ]);
      setProducts(prodRes.products);
      setSubscriptions(subRes.subscriptions);
      setCalendarDays(calRes.days);
      setWallet(walRes);
      onRefreshUser();
    } catch (err) {
      Alert.alert('Error', err instanceof Error ? err.message : 'Failed to load data');
    } finally {
      setRefreshing(false);
    }
  }, [onRefreshUser]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleCreateSubscription = async () => {
    if (!subModalProduct) return;
    setBusy(true);
    try {
      const res = await apiFetch<{ message: string }>('/consumer/subscriptions', {
        method: 'POST',
        body: JSON.stringify({
          productId: subModalProduct.id,
          quantity: subQty,
          frequency: subFreq,
          weekdays: subFreq === 'WEEKDAYS' ? subWeekdays : [],
          startDate: subStartDate.trim() || istMeta.earliestEditableDate,
        }),
      });
      setSubModalProduct(null);
      Alert.alert('Subscribed', res.message);
      loadAll();
    } catch (err) {
      Alert.alert('Error', err instanceof Error ? err.message : 'Failed to subscribe');
    } finally {
      setBusy(false);
    }
  };

  const handleSkipTomorrow = async (subId: string) => {
    setBusy(true);
    try {
      const res = await apiFetch<{ message: string }>(`/consumer/subscriptions/${subId}/skip`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      Alert.alert('Delivery Updated', res.message);
      loadAll();
    } catch (err) {
      Alert.alert('Error', err instanceof Error ? err.message : 'Failed to skip');
    } finally {
      setBusy(false);
    }
  };

  const handleChangeQty = async (sub: Subscription, delta: number) => {
    const nextQty = Math.max(1, sub.quantity + delta);
    if (nextQty === sub.quantity) return;
    try {
      const res = await apiFetch<{ message: string }>(`/consumer/subscriptions/${sub.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ quantity: nextQty }),
      });
      Alert.alert('Quantity Updated', res.message);
      loadAll();
    } catch (err) {
      Alert.alert('Error', err instanceof Error ? err.message : 'Failed to update quantity');
    }
  };

  const handlePauseRange = async () => {
    if (!pauseModalSub) return;
    setBusy(true);
    try {
      const res = await apiFetch<{ message: string }>(`/consumer/subscriptions/${pauseModalSub.id}/pause`, {
        method: 'POST',
        body: JSON.stringify({ pausedFrom: pauseFrom, pausedTo: pauseTo }),
      });
      setPauseModalSub(null);
      Alert.alert('Vacation Pause Saved', res.message);
      loadAll();
    } catch (err) {
      Alert.alert('Error', err instanceof Error ? err.message : 'Failed to pause');
    } finally {
      setBusy(false);
    }
  };

  const handleOneTimeAddon = async (product: Product) => {
    try {
      const res = await apiFetch<{ message: string }>('/consumer/addons', {
        method: 'POST',
        body: JSON.stringify({ productId: product.id, quantity: 1 }),
      });
      Alert.alert('Add-on Scheduled', res.message);
      loadAll();
    } catch (err) {
      Alert.alert('Error', err instanceof Error ? err.message : 'Failed to add');
    }
  };

  const handleSaveInstructions = async (text: string) => {
    setInstructionsText(text);
    try {
      await apiFetch('/consumer/profile/instructions', {
        method: 'PATCH',
        body: JSON.stringify({ deliveryInstructions: text }),
      });
      Alert.alert('Saved', 'Delivery instructions updated for your rider.');
    } catch (err) {
      Alert.alert('Error', err instanceof Error ? err.message : 'Failed to save instructions');
    }
  };

  const handleStartRecharge = async () => {
    const rupees = Number(rechargeAmountRupees);
    if (!rupees || rupees < 100) {
      Alert.alert('Invalid Amount', 'Minimum recharge is ₹100');
      return;
    }
    setBusy(true);
    try {
      const order = await apiFetch<NonNullable<typeof rzpCheckout>>('/consumer/wallet/recharge/order', {
        method: 'POST',
        body: JSON.stringify({ amountPaise: Math.round(rupees * 100) }),
      });
      setRzpCheckout(order);
    } catch (err) {
      Alert.alert('Error', err instanceof Error ? err.message : 'Failed to create order');
    } finally {
      setBusy(false);
    }
  };

  const handleCompleteTestPayment = async (livePayload?: {
    razorpayOrderId: string;
    razorpayPaymentId: string;
    razorpaySignature: string;
  }) => {
    if (!rzpCheckout) return;
    setBusy(true);
    try {
      const body = livePayload
        ? livePayload
        : {
            razorpayOrderId: rzpCheckout.razorpayOrderId,
            razorpayPaymentId: `pay_test_${rzpMethod.toLowerCase()}_${Date.now()}`,
            simulateTestPayment: true,
          };
      const res = await apiFetch<{ creditedPaise: number; bonusPaise: number }>(
        '/consumer/wallet/recharge/verify',
        {
          method: 'POST',
          body: JSON.stringify(body),
        }
      );
      setRzpCheckout(null);
      Alert.alert(
        'Payment Successful',
        `Credited ${formatRupees(res.creditedPaise)}${
          res.bonusPaise > 0 ? ` + ${formatRupees(res.bonusPaise)} offer bonus!` : '!'
        }`
      );
      loadAll();
    } catch (err) {
      Alert.alert('Payment Failed', err instanceof Error ? err.message : 'Verification failed');
    } finally {
      setBusy(false);
    }
  };

  const handlePickComplaintPhoto = async () => {
    const res = await ImagePicker.launchImageLibraryAsync({ quality: 0.4, base64: false });
    if (!res.canceled && res.assets[0]) {
      setComplaintPhoto(res.assets[0].uri);
    }
  };

  const handleSubmitComplaint = async () => {
    if (complaintDesc.trim().length < 5) {
      Alert.alert('Details Required', 'Please describe the issue (min 5 characters).');
      return;
    }
    setBusy(true);
    try {
      await apiFetch('/consumer/complaints', {
        method: 'POST',
        body: JSON.stringify({
          deliveryDate: istMeta.todayIST,
          category: complaintCategory,
          description: complaintDesc.trim(),
          photoUrl: complaintPhoto,
        }),
      });
      setComplaintModal(false);
      setComplaintDesc('');
      setComplaintPhoto(undefined);
      Alert.alert('Complaint Submitted', 'Our ops team will review and issue a refund if eligible.');
    } catch (err) {
      Alert.alert('Error', err instanceof Error ? err.message : 'Failed to submit complaint');
    } finally {
      setBusy(false);
    }
  };

  const streak = user.streak?.currentStreak ?? 0;
  const nextMilestone = streak < 7 ? 7 : streak < 30 ? 30 : 90;
  const claimedMilestones: number[] = user.streak?.claimedMilestones
    ? JSON.parse(user.streak.claimedMilestones)
    : [];

  return (
    <SafeAreaView style={styles.container}>
      {/* Top Header */}
      <View style={styles.header}>
        <View style={{ flex: 1 }}>
          <Text style={styles.headerGreeting}>Good Morning, {user.name.split(' ')[0]}</Text>
          <Text style={styles.headerSub}>
            {istMeta.todayIST} IST • Cutoff {istMeta.orderCutoffTime}
          </Text>
        </View>
        <TouchableOpacity style={styles.walletPill} onPress={() => setTab('WALLET')}>
          <Ionicons name="wallet" size={14} color={COLORS.primary} />
          <Text style={styles.walletPillText}>
            {wallet ? formatRupees(wallet.balancePaise) : '₹0'}
          </Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.iconBtn} onPress={onLogout}>
          <Ionicons name="log-out-outline" size={20} color="#fff" />
        </TouchableOpacity>
      </View>

      <ScrollView
        style={styles.body}
        contentContainerStyle={{ paddingBottom: 24 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={loadAll} />}
      >
        {istMeta.isAfterCutoff && (
          <View style={styles.alertAmber}>
            <Ionicons name="time" size={18} color="#92400E" />
            <View style={{ flex: 1 }}>
              <Text style={styles.alertAmberTitle}>Past {istMeta.orderCutoffTime} IST Cutoff</Text>
              <Text style={styles.alertAmberText}>
                Tomorrow is locked for packing. Edits apply from {istMeta.earliestEditableDate}.
              </Text>
            </View>
          </View>
        )}

        {wallet?.isLowBalance && (
          <TouchableOpacity style={styles.alertRed} onPress={() => setTab('WALLET')}>
            <Ionicons name="warning" size={18} color="#991B1B" />
            <View style={{ flex: 1 }}>
              <Text style={styles.alertRedTitle}>
                Low Balance ({formatRupees(wallet.balancePaise)})
              </Text>
              <Text style={styles.alertRedText}>
                Covers less than 2 days of deliveries. Tap to recharge.
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color="#991B1B" />
          </TouchableOpacity>
        )}

        {tab === 'HOME' && (
          <View>
            {/* Streak Hero Card */}
            <View style={[styles.streakCard, SHADOW]}>
              <View style={styles.rowBetween}>
                <View style={[styles.row, { gap: 8 }]}>
                  <View style={styles.flameCircle}>
                    <Ionicons name="flame" size={20} color="#FBBF24" />
                  </View>
                  <View>
                    <Text style={styles.streakCount}>{streak} Day Delivery Streak</Text>
                    <Text style={styles.streakSub}>
                      {nextMilestone - streak} days to {nextMilestone}-day reward
                    </Text>
                  </View>
                </View>
              </View>
              <View style={styles.progressTrack}>
                <View
                  style={[
                    styles.progressFill,
                    { width: `${Math.min(100, (streak / nextMilestone) * 100)}%` },
                  ]}
                />
              </View>
              <View style={[styles.row, { gap: 8, marginTop: 12, flexWrap: 'wrap' }]}>
                {[7, 30, 90].map((m) => {
                  const earned = claimedMilestones.includes(m) || streak >= m;
                  return (
                    <View
                      key={m}
                      style={[
                        styles.badgePill,
                        { backgroundColor: earned ? '#34D399' : 'rgba(255,255,255,0.14)' },
                      ]}
                    >
                      <Text
                        style={{
                          fontSize: 11,
                          fontWeight: '700',
                          color: earned ? '#064E3B' : '#E2E8F0',
                        }}
                      >
                        {earned ? `★ ${m}-Day Earned` : `${m}-Day Goal`}
                      </Text>
                    </View>
                  );
                })}
              </View>
            </View>

            {/* Subscriptions */}
            <View style={[styles.rowBetween, { marginTop: 6, marginBottom: 10 }]}>
              <Text style={styles.sectionTitle}>Active Subscriptions</Text>
              <TouchableOpacity onPress={() => setTab('CATALOGUE')}>
                <Text style={styles.linkText}>+ Add New</Text>
              </TouchableOpacity>
            </View>

            {subscriptions.length === 0 ? (
              <View style={[styles.card, SHADOW, { alignItems: 'center', paddingVertical: 24 }]}>
                <Ionicons name="basket-outline" size={36} color={COLORS.textMuted} />
                <Text style={[styles.cardTitle, { marginTop: 8 }]}>No Active Subscriptions</Text>
                <Text style={[styles.muted, { marginBottom: 14 }]}>
                  Start a daily milk plan in 30 seconds
                </Text>
                <TouchableOpacity style={styles.primaryBtn} onPress={() => setTab('CATALOGUE')}>
                  <Text style={styles.primaryBtnText}>Browse Catalogue</Text>
                </TouchableOpacity>
              </View>
            ) : (
              subscriptions.map((sub) => (
                <View key={sub.id} style={[styles.card, SHADOW]}>
                  <View style={styles.rowBetween}>
                    <View style={[styles.row, { gap: 12, flex: 1 }]}>
                      <View style={styles.prodIconBox}>
                        <Ionicons
                          name={getCategoryIcon(sub.product.category)}
                          size={22}
                          color={COLORS.primary}
                        />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.cardTitle}>
                          {sub.product.name} • {sub.product.unit}
                        </Text>
                        <Text style={styles.muted}>
                          {sub.frequency} • {formatRupees(sub.product.pricePaise * sub.quantity)}/day
                        </Text>
                        {sub.pausedFrom && sub.pausedTo && (
                          <Text style={styles.pausedTag}>
                            Paused {sub.pausedFrom} → {sub.pausedTo}
                          </Text>
                        )}
                      </View>
                    </View>

                    {/* Quantity Stepper */}
                    <View style={styles.stepper}>
                      <TouchableOpacity
                        style={styles.stepBtn}
                        onPress={() => handleChangeQty(sub, -1)}
                      >
                        <Ionicons name="remove" size={16} color={COLORS.primary} />
                      </TouchableOpacity>
                      <Text style={styles.stepVal}>{sub.quantity}</Text>
                      <TouchableOpacity
                        style={styles.stepBtn}
                        onPress={() => handleChangeQty(sub, 1)}
                      >
                        <Ionicons name="add" size={16} color={COLORS.primary} />
                      </TouchableOpacity>
                    </View>
                  </View>

                  <View style={[styles.row, { marginTop: 14, gap: 8 }]}>
                    <TouchableOpacity
                      style={[styles.outlineBtn, { flex: 1 }]}
                      onPress={() => handleSkipTomorrow(sub.id)}
                    >
                      <Text style={styles.outlineBtnText}>Skip Next</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[styles.outlineBtn, { flex: 1 }]}
                      onPress={() => {
                        setPauseModalSub(sub);
                        setPauseFrom(istMeta.earliestEditableDate);
                        setPauseTo(istMeta.earliestEditableDate);
                      }}
                    >
                      <Text style={styles.outlineBtnText}>Vacation Pause</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              ))
            )}

            {/* Delivery Instructions */}
            <Text style={[styles.sectionTitle, { marginTop: 8, marginBottom: 10 }]}>
              Delivery Instructions
            </Text>
            <View style={[styles.card, SHADOW]}>
              <View style={[styles.row, { flexWrap: 'wrap', gap: 8, marginBottom: 12 }]}>
                {INSTRUCTION_PRESETS.map((preset) => (
                  <TouchableOpacity
                    key={preset}
                    style={[styles.chip, instructionsText === preset && styles.chipActive]}
                    onPress={() => handleSaveInstructions(preset)}
                  >
                    <Text
                      style={[
                        styles.chipText,
                        instructionsText === preset && styles.chipTextActive,
                      ]}
                    >
                      {preset}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
              <TextInput
                style={styles.input}
                value={instructionsText}
                onChangeText={setInstructionsText}
                placeholder="Custom note for rider..."
                placeholderTextColor="#94A3B8"
              />
              <TouchableOpacity
                style={styles.outlineBtn}
                onPress={() => handleSaveInstructions(instructionsText)}
              >
                <Text style={styles.outlineBtnText}>Save Instructions</Text>
              </TouchableOpacity>
            </View>

            <TouchableOpacity
              style={[styles.card, styles.rowBetween, { borderColor: '#FECACA' }]}
              onPress={() => setComplaintModal(true)}
            >
              <View style={[styles.row, { gap: 10 }]}>
                <Ionicons name="chatbubble-ellipses-outline" size={20} color={COLORS.danger} />
                <Text style={{ color: COLORS.danger, fontWeight: '700', fontSize: 14 }}>
                  Report Spoilt, Leaked, or Missed Delivery
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color={COLORS.danger} />
            </TouchableOpacity>
          </View>
        )}

        {tab === 'CATALOGUE' && (
          <View>
            <Text style={[styles.sectionTitle, { marginBottom: 10 }]}>Fresh Dairy Catalogue</Text>
            {products.map((p) => (
              <View key={p.id} style={[styles.card, SHADOW]}>
                <View style={[styles.row, { gap: 12 }]}>
                  <View style={styles.prodIconBox}>
                    <Ionicons name={getCategoryIcon(p.category)} size={24} color={COLORS.primary} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <View style={styles.rowBetween}>
                      <Text style={styles.cardTitle}>{p.name}</Text>
                      <Text style={styles.priceTag}>{formatRupees(p.pricePaise)}</Text>
                    </View>
                    <Text style={styles.muted}>{p.unit}</Text>
                    {p.description ? <Text style={styles.desc}>{p.description}</Text> : null}
                  </View>
                </View>

                <View style={[styles.row, { marginTop: 12, gap: 10 }]}>
                  <TouchableOpacity
                    style={[styles.primaryBtn, { flex: 1 }]}
                    onPress={() => {
                      setSubModalProduct(p);
                      setSubQty(1);
                      setSubStartDate(istMeta.earliestEditableDate);
                    }}
                  >
                    <Text style={styles.primaryBtnText}>Subscribe</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.outlineBtn, { flex: 1 }]}
                    onPress={() => handleOneTimeAddon(p)}
                  >
                    <Text style={styles.outlineBtnText}>+1 Tomorrow</Text>
                  </TouchableOpacity>
                </View>
              </View>
            ))}
          </View>
        )}

        {tab === 'CALENDAR' && (
          <View>
            <Text style={[styles.sectionTitle, { marginBottom: 10 }]}>Delivery Calendar (IST)</Text>
            <View style={[styles.card, SHADOW]}>
              <View style={styles.calGrid}>
                {calendarDays.map((day) => {
                  const bg =
                    day.status === 'DELIVERED'
                      ? '#DCFCE7'
                      : day.status === 'SKIPPED' || day.status === 'PAUSED'
                      ? '#FEF3C7'
                      : day.status === 'NOT_DELIVERED'
                      ? '#FEE2E2'
                      : day.status === 'SCHEDULED'
                      ? '#E0F2FE'
                      : '#F1F5F9';
                  const fg =
                    day.status === 'DELIVERED'
                      ? '#166534'
                      : day.status === 'SKIPPED' || day.status === 'PAUSED'
                      ? '#92400E'
                      : day.status === 'NOT_DELIVERED'
                      ? '#991B1B'
                      : day.status === 'SCHEDULED'
                      ? '#075985'
                      : '#64748B';
                  const dayNum = day.date.slice(-2);
                  const isToday = day.date === istMeta.todayIST;
                  return (
                    <TouchableOpacity
                      key={day.date}
                      style={[
                        styles.calCell,
                        { backgroundColor: bg },
                        isToday && { borderWidth: 2, borderColor: COLORS.primary },
                      ]}
                      onPress={() => setSelectedCalDay(day)}
                    >
                      <Text style={[styles.calDayNum, { color: fg }]}>{dayNum}</Text>
                      <Text style={[styles.calMini, { color: fg }]} numberOfLines={1}>
                        {day.status === 'DELIVERED'
                          ? '✓'
                          : day.status === 'NOT_DELIVERED'
                          ? '✕'
                          : day.status === 'SKIPPED'
                          ? 'SKIP'
                          : day.status === 'SCHEDULED'
                          ? 'NEXT'
                          : '—'}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              {selectedCalDay && (
                <View style={styles.calDetailBox}>
                  <Text style={styles.cardTitle}>{selectedCalDay.date}</Text>
                  <Text style={styles.muted}>
                    Status: {selectedCalDay.status}
                    {selectedCalDay.reason ? ` (${selectedCalDay.reason})` : ''}
                    {selectedCalDay.totalPaise
                      ? ` • ${formatRupees(selectedCalDay.totalPaise)}`
                      : ''}
                  </Text>
                </View>
              )}
            </View>
          </View>
        )}

        {tab === 'WALLET' && wallet && (
          <View>
            <View style={[styles.walletHero, SHADOW]}>
              <Text style={styles.walletLabel}>PREPAID WALLET BALANCE</Text>
              <Text style={styles.walletAmount}>{formatRupees(wallet.balancePaise)}</Text>
              {wallet.daysCovered !== null && (
                <Text style={styles.walletSub}>
                  Covers ~{wallet.daysCovered} days of scheduled deliveries
                </Text>
              )}
            </View>

            {wallet.activeOffers.length > 0 && (
              <View style={styles.offerBox}>
                <View style={[styles.row, { gap: 6, marginBottom: 4 }]}>
                  <Ionicons name="pricetag" size={15} color="#065F46" />
                  <Text style={styles.offerTitle}>Available Offers</Text>
                </View>
                {wallet.activeOffers.map((o) => (
                  <Text key={o.id} style={styles.offerLine}>
                    • {o.title}: {o.description}
                  </Text>
                ))}
              </View>
            )}

            <View style={[styles.card, SHADOW]}>
              <Text style={styles.cardTitle}>Add Money via Razorpay</Text>
              <View style={[styles.row, { gap: 8, marginVertical: 12 }]}>
                {['500', '1000', '2000'].map((amt) => (
                  <TouchableOpacity
                    key={amt}
                    style={[styles.chip, rechargeAmountRupees === amt && styles.chipActive]}
                    onPress={() => setRechargeAmountRupees(amt)}
                  >
                    <Text
                      style={[
                        styles.chipText,
                        rechargeAmountRupees === amt && styles.chipTextActive,
                      ]}
                    >
                      ₹{amt}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
              <TextInput
                style={styles.input}
                value={rechargeAmountRupees}
                onChangeText={setRechargeAmountRupees}
                keyboardType="number-pad"
                placeholder="Enter amount in ₹"
              />
              <TouchableOpacity
                style={styles.primaryBtn}
                onPress={handleStartRecharge}
                disabled={busy}
              >
                {busy ? (
                  <ActivityIndicator color="#fff" />
                ) : (
                  <Text style={styles.primaryBtnText}>
                    Proceed to Pay ₹{rechargeAmountRupees}
                  </Text>
                )}
              </TouchableOpacity>
            </View>

            <Text style={[styles.sectionTitle, { marginBottom: 10 }]}>Wallet Statement</Text>
            <View style={[styles.card, SHADOW]}>
              {wallet.transactions.map((t) => (
                <View key={t.id} style={styles.txnRow}>
                  <View
                    style={[
                      styles.txnIcon,
                      {
                        backgroundColor:
                          t.direction === 'IN' ? COLORS.primaryLight : COLORS.dangerLight,
                      },
                    ]}
                  >
                    <Ionicons
                      name={t.direction === 'IN' ? 'arrow-down' : 'arrow-up'}
                      size={14}
                      color={t.direction === 'IN' ? COLORS.primary : COLORS.danger}
                    />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.txnDesc}>{t.description}</Text>
                    <Text style={styles.txnType}>{t.type}</Text>
                  </View>
                  <Text
                    style={[
                      styles.txnAmt,
                      { color: t.direction === 'IN' ? COLORS.primaryMid : COLORS.danger },
                    ]}
                  >
                    {t.direction === 'IN' ? '+' : '-'}
                    {formatRupees(t.amountPaise)}
                  </Text>
                </View>
              ))}
            </View>
          </View>
        )}
      </ScrollView>

      {/* Bottom Tab Bar */}
      <View style={styles.tabBar}>
        {(
          [
            { key: 'HOME', label: 'Home', icon: 'home' },
            { key: 'CATALOGUE', label: 'Shop', icon: 'storefront' },
            { key: 'CALENDAR', label: 'Calendar', icon: 'calendar' },
            { key: 'WALLET', label: 'Wallet', icon: 'wallet' },
          ] as const
        ).map((item) => {
          const active = tab === item.key;
          return (
            <TouchableOpacity
              key={item.key}
              style={styles.tabItem}
              onPress={() => setTab(item.key)}
            >
              <Ionicons
                name={item.icon}
                size={20}
                color={active ? COLORS.primary : COLORS.textMuted}
              />
              <Text style={[styles.tabText, active && styles.tabTextActive]}>{item.label}</Text>
            </TouchableOpacity>
          );
        })}
      </View>

      {/* Subscribe Modal */}
      <Modal visible={!!subModalProduct} transparent animationType="slide">
        <View style={styles.modalBackdrop}>
          <View style={styles.modalSheet}>
            <Text style={styles.modalTitle}>Subscribe: {subModalProduct?.name}</Text>
            <View style={[styles.rowBetween, { marginBottom: 14 }]}>
              <Text style={styles.label}>Quantity per delivery</Text>
              <View style={styles.stepper}>
                <TouchableOpacity
                  style={styles.stepBtn}
                  onPress={() => setSubQty(Math.max(1, subQty - 1))}
                >
                  <Ionicons name="remove" size={16} color={COLORS.primary} />
                </TouchableOpacity>
                <Text style={styles.stepVal}>{subQty}</Text>
                <TouchableOpacity style={styles.stepBtn} onPress={() => setSubQty(subQty + 1)}>
                  <Ionicons name="add" size={16} color={COLORS.primary} />
                </TouchableOpacity>
              </View>
            </View>

            <Text style={styles.label}>Frequency</Text>
            <View style={[styles.row, { gap: 8, marginBottom: 12, flexWrap: 'wrap' }]}>
              {(['DAILY', 'ALTERNATE_DAYS', 'WEEKDAYS'] as const).map((f) => (
                <TouchableOpacity
                  key={f}
                  style={[styles.chip, subFreq === f && styles.chipActive]}
                  onPress={() => setSubFreq(f)}
                >
                  <Text style={[styles.chipText, subFreq === f && styles.chipTextActive]}>{f}</Text>
                </TouchableOpacity>
              ))}
            </View>

            {subFreq === 'WEEKDAYS' && (
              <View style={[styles.row, { flexWrap: 'wrap', gap: 6, marginBottom: 12 }]}>
                {WEEKDAY_LABELS.map((lbl, idx) => {
                  const active = subWeekdays.includes(idx);
                  return (
                    <TouchableOpacity
                      key={lbl}
                      style={[styles.chip, active && styles.chipActive]}
                      onPress={() =>
                        setSubWeekdays((prev) =>
                          prev.includes(idx) ? prev.filter((x) => x !== idx) : [...prev, idx]
                        )
                      }
                    >
                      <Text style={[styles.chipText, active && styles.chipTextActive]}>{lbl}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            )}

            <Text style={styles.label}>
              Start Date (YYYY-MM-DD, earliest {istMeta.earliestEditableDate})
            </Text>
            <TextInput
              style={styles.input}
              value={subStartDate}
              onChangeText={setSubStartDate}
              placeholder={istMeta.earliestEditableDate}
            />
            <View style={[styles.row, { gap: 10, marginTop: 8 }]}>
              <TouchableOpacity
                style={[styles.outlineBtn, { flex: 1 }]}
                onPress={() => setSubModalProduct(null)}
              >
                <Text style={styles.outlineBtnText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.primaryBtn, { flex: 1 }]}
                onPress={handleCreateSubscription}
              >
                <Text style={styles.primaryBtnText}>Confirm Plan</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Vacation Pause Modal */}
      <Modal visible={!!pauseModalSub} transparent animationType="slide">
        <View style={styles.modalBackdrop}>
          <View style={styles.modalSheet}>
            <Text style={styles.modalTitle}>Vacation Pause</Text>
            <Text style={styles.label}>From (YYYY-MM-DD)</Text>
            <TextInput style={styles.input} value={pauseFrom} onChangeText={setPauseFrom} />
            <Text style={styles.label}>To (YYYY-MM-DD)</Text>
            <TextInput style={styles.input} value={pauseTo} onChangeText={setPauseTo} />
            <View style={[styles.row, { gap: 10 }]}>
              <TouchableOpacity
                style={[styles.outlineBtn, { flex: 1 }]}
                onPress={() => setPauseModalSub(null)}
              >
                <Text style={styles.outlineBtnText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.primaryBtn, { flex: 1 }]} onPress={handlePauseRange}>
                <Text style={styles.primaryBtnText}>Save Pause</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Razorpay Test Mode Modal */}
      <Modal visible={!!rzpCheckout} transparent animationType="slide">
        <View style={styles.modalBackdrop}>
          <View style={styles.modalSheet}>
            <Text style={styles.modalTitle}>Razorpay Test Checkout</Text>
            <Text style={styles.muted}>Order: {rzpCheckout?.razorpayOrderId}</Text>
            <Text style={[styles.cardTitle, { fontSize: 22, marginVertical: 6 }]}>
              {rzpCheckout ? formatRupees(rzpCheckout.amountPaise) : ''}
            </Text>
            {rzpCheckout?.appliedOffer && (
              <View style={styles.offerBox}>
                <Text style={styles.offerTitle}>
                  Offer Applied: {rzpCheckout.appliedOffer.title}
                </Text>
                <Text style={styles.offerLine}>
                  Bonus credit: {formatRupees(rzpCheckout.appliedOffer.bonusPaise)}
                </Text>
              </View>
            )}
            {rzpCheckout?.mode === 'live_test' ? (
              <View style={{ height: 420, marginBottom: 12 }}>
                <WebView
                  originWhitelist={['*']}
                  source={{
                    html: `<!DOCTYPE html><html><body style="margin:0;padding:16px;font-family:sans-serif;">
                      <script src="https://checkout.razorpay.com/v1/checkout.js"></script>
                      <script>
                        var rzp = new Razorpay({
                          key: "${rzpCheckout.keyId}",
                          amount: ${rzpCheckout.amountPaise},
                          currency: "INR",
                          name: "Worli Dairy",
                          description: "Wallet Recharge",
                          order_id: "${rzpCheckout.razorpayOrderId}",
                          prefill: { contact: "${user.phone}", name: "${user.name}" },
                          handler: function (res) {
                            window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'SUCCESS', payload: res }));
                          },
                          modal: {
                            ondismiss: function () {
                              window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'DISMISS' }));
                            }
                          }
                        });
                        rzp.open();
                      </script>
                    </body></html>`,
                  }}
                  onMessage={(event) => {
                    try {
                      const msg = JSON.parse(event.nativeEvent.data);
                      if (msg.type === 'SUCCESS') {
                        handleCompleteTestPayment({
                          razorpayOrderId: msg.payload.razorpay_order_id,
                          razorpayPaymentId: msg.payload.razorpay_payment_id,
                          razorpaySignature: msg.payload.razorpay_signature,
                        });
                      } else if (msg.type === 'DISMISS') {
                        setRzpCheckout(null);
                      }
                    } catch {
                      // ignore
                    }
                  }}
                />
              </View>
            ) : (
              <>
                <Text style={styles.label}>Payment Method (Test Mode)</Text>
                <View style={[styles.row, { gap: 10, marginBottom: 16 }]}>
                  {(['UPI', 'CARD'] as const).map((m) => (
                    <TouchableOpacity
                      key={m}
                      style={[styles.chip, rzpMethod === m && styles.chipActive]}
                      onPress={() => setRzpMethod(m)}
                    >
                      <Text style={[styles.chipText, rzpMethod === m && styles.chipTextActive]}>
                        {m === 'UPI' ? 'UPI (success@razorpay)' : 'Test Visa Card'}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
                <View style={[styles.row, { gap: 10 }]}>
                  <TouchableOpacity
                    style={[styles.outlineBtn, { flex: 1 }]}
                    onPress={() => setRzpCheckout(null)}
                  >
                    <Text style={styles.outlineBtnText}>Cancel</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.primaryBtn, { flex: 1 }]}
                    onPress={() => handleCompleteTestPayment()}
                    disabled={busy}
                  >
                    <Text style={styles.primaryBtnText}>Simulate Success</Text>
                  </TouchableOpacity>
                </View>
              </>
            )}
          </View>
        </View>
      </Modal>

      {/* Complaint Modal */}
      <Modal visible={complaintModal} transparent animationType="slide">
        <View style={styles.modalBackdrop}>
          <View style={styles.modalSheet}>
            <Text style={styles.modalTitle}>Raise a Complaint</Text>
            <View style={[styles.row, { gap: 6, marginBottom: 12, flexWrap: 'wrap' }]}>
              {(['SPOILT', 'LEAKED', 'MISSED_DELIVERY'] as const).map((c) => (
                <TouchableOpacity
                  key={c}
                  style={[styles.chip, complaintCategory === c && styles.chipActive]}
                  onPress={() => setComplaintCategory(c)}
                >
                  <Text style={[styles.chipText, complaintCategory === c && styles.chipTextActive]}>
                    {c}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
            <TextInput
              style={[styles.input, { height: 84, textAlignVertical: 'top' }]}
              multiline
              value={complaintDesc}
              onChangeText={setComplaintDesc}
              placeholder="Describe the issue..."
            />
            <TouchableOpacity style={styles.outlineBtn} onPress={handlePickComplaintPhoto}>
              <Text style={styles.outlineBtnText}>
                {complaintPhoto ? 'Photo Attached ✓' : 'Attach Photo (Optional)'}
              </Text>
            </TouchableOpacity>
            <View style={[styles.row, { gap: 10, marginTop: 14 }]}>
              <TouchableOpacity
                style={[styles.outlineBtn, { flex: 1 }]}
                onPress={() => setComplaintModal(false)}
              >
                <Text style={styles.outlineBtnText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.primaryBtn, { flex: 1 }]}
                onPress={handleSubmitComplaint}
              >
                <Text style={styles.primaryBtnText}>Submit</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.bg },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 14,
    backgroundColor: COLORS.primary,
    gap: 10,
  },
  headerGreeting: { fontSize: 18, fontWeight: '800', color: '#fff' },
  headerSub: { fontSize: 12, color: '#BBF7D0', marginTop: 2 },
  walletPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#fff',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 20,
  },
  walletPillText: { fontSize: 13, fontWeight: '800', color: COLORS.primary },
  iconBtn: { padding: 6 },
  body: { flex: 1, padding: 16 },
  sectionTitle: { fontSize: 16, fontWeight: '800', color: COLORS.text },
  linkText: { fontSize: 13, fontWeight: '700', color: COLORS.primary },
  card: {
    backgroundColor: COLORS.surface,
    borderRadius: 18,
    padding: 16,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  cardTitle: { fontSize: 15, fontWeight: '700', color: COLORS.text },
  muted: { fontSize: 12, color: COLORS.textMuted, marginTop: 2 },
  desc: { fontSize: 12, color: '#475569', marginTop: 4 },
  priceTag: { fontSize: 16, fontWeight: '800', color: COLORS.primary },
  row: { flexDirection: 'row', alignItems: 'center' },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  prodIconBox: {
    width: 44,
    height: 44,
    borderRadius: 12,
    backgroundColor: COLORS.primaryLight,
    justifyContent: 'center',
    alignItems: 'center',
  },
  stepper: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: COLORS.primaryLight,
    borderRadius: 10,
    paddingHorizontal: 4,
    paddingVertical: 4,
  },
  stepBtn: { paddingHorizontal: 8, paddingVertical: 4 },
  stepVal: { fontSize: 14, fontWeight: '800', color: COLORS.primary, minWidth: 20, textAlign: 'center' },
  pausedTag: { fontSize: 11, fontWeight: '700', color: COLORS.accent, marginTop: 4 },
  alertAmber: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: COLORS.accentLight,
    padding: 12,
    borderRadius: 14,
    marginBottom: 12,
  },
  alertAmberTitle: { fontWeight: '800', color: '#92400E', fontSize: 13 },
  alertAmberText: { color: '#92400E', fontSize: 12, marginTop: 1 },
  alertRed: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: COLORS.dangerLight,
    padding: 12,
    borderRadius: 14,
    marginBottom: 12,
  },
  alertRedTitle: { fontWeight: '800', color: '#991B1B', fontSize: 13 },
  alertRedText: { color: '#991B1B', fontSize: 12, marginTop: 1 },
  streakCard: {
    backgroundColor: COLORS.primary,
    borderRadius: 20,
    padding: 18,
    marginBottom: 16,
  },
  flameCircle: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: 'rgba(255,255,255,0.16)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  streakCount: { fontSize: 18, fontWeight: '800', color: '#fff' },
  streakSub: { fontSize: 12, color: '#BBF7D0', marginTop: 2 },
  progressTrack: { height: 8, backgroundColor: 'rgba(255,255,255,0.18)', borderRadius: 4, marginTop: 14 },
  progressFill: { height: 8, backgroundColor: '#34D399', borderRadius: 4 },
  badgePill: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 12 },
  primaryBtn: {
    backgroundColor: COLORS.primary,
    paddingVertical: 13,
    paddingHorizontal: 16,
    borderRadius: 12,
    alignItems: 'center',
  },
  primaryBtnText: { color: '#fff', fontWeight: '700', fontSize: 14 },
  outlineBtn: {
    borderWidth: 1,
    borderColor: COLORS.primary,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
    alignItems: 'center',
  },
  outlineBtnText: { color: COLORS.primary, fontWeight: '700', fontSize: 13 },
  chip: {
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 20,
    paddingHorizontal: 12,
    paddingVertical: 7,
    backgroundColor: '#fff',
  },
  chipActive: { backgroundColor: COLORS.primary, borderColor: COLORS.primary },
  chipText: { fontSize: 12, color: COLORS.text, fontWeight: '600' },
  chipTextActive: { color: '#fff' },
  input: {
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 12,
    padding: 12,
    backgroundColor: '#F8FAFC',
    marginBottom: 10,
    color: COLORS.text,
  },
  calGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  calCell: {
    width: '12.5%',
    minWidth: 40,
    aspectRatio: 1,
    borderRadius: 10,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 2,
  },
  calDayNum: { fontSize: 13, fontWeight: '800' },
  calMini: { fontSize: 9, fontWeight: '800', marginTop: 1 },
  calDetailBox: {
    marginTop: 14,
    padding: 12,
    borderRadius: 12,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  walletHero: { backgroundColor: COLORS.primary, borderRadius: 20, padding: 20, marginBottom: 14 },
  walletLabel: { color: '#BBF7D0', fontSize: 11, fontWeight: '800', letterSpacing: 0.8 },
  walletAmount: { color: '#fff', fontSize: 34, fontWeight: '800', marginTop: 4 },
  walletSub: { color: '#DCFCE7', fontSize: 12, marginTop: 4 },
  offerBox: { backgroundColor: '#ECFDF5', padding: 14, borderRadius: 14, marginBottom: 14 },
  offerTitle: { color: '#065F46', fontWeight: '800', fontSize: 13 },
  offerLine: { color: '#047857', fontSize: 12, marginTop: 3 },
  txnRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  txnIcon: { width: 30, height: 30, borderRadius: 15, justifyContent: 'center', alignItems: 'center' },
  txnDesc: { fontSize: 13, fontWeight: '600', color: COLORS.text },
  txnType: { fontSize: 11, color: COLORS.textMuted, marginTop: 1 },
  txnAmt: { fontSize: 14, fontWeight: '800' },
  tabBar: {
    flexDirection: 'row',
    backgroundColor: '#fff',
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
    paddingVertical: 10,
  },
  tabItem: { flex: 1, alignItems: 'center', gap: 3 },
  tabText: { fontSize: 11, fontWeight: '700', color: COLORS.textMuted },
  tabTextActive: { color: COLORS.primary },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15,23,42,0.55)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    backgroundColor: '#fff',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 20,
    paddingBottom: 28,
  },
  modalTitle: { fontSize: 18, fontWeight: '800', marginBottom: 12, color: COLORS.text },
  label: { fontSize: 12, fontWeight: '700', color: COLORS.textMuted, marginBottom: 6 },
});
