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
import * as ImagePicker from 'expo-image-picker';
import { WebView } from 'react-native-webview';
import { apiFetch, formatRupees } from '../api/client';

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
const INSTRUCTION_PRESETS = [
  'Leave at the door',
  'Ring the bell',
  'Hang bag on the gate',
];

export function ConsumerApp({ user, istMeta, onLogout, onRefreshUser }: Props) {
  const [tab, setTab] = useState<'HOME' | 'CATALOGUE' | 'CALENDAR' | 'WALLET'>('HOME');
  const [refreshing, setRefreshing] = useState(false);

  const [products, setProducts] = useState<Product[]>([]);
  const [subscriptions, setSubscriptions] = useState<Subscription[]>([]);
  const [calendarDays, setCalendarDays] = useState<CalendarDay[]>([]);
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

  return (
    <SafeAreaView style={styles.container}>
      {/* Header */}
      <View style={styles.header}>
        <View>
          <Text style={styles.headerTitle}>Hi, {user.name}</Text>
          <Text style={styles.headerSub}>
            IST {istMeta.todayIST} • Cutoff {istMeta.orderCutoffTime}
          </Text>
        </View>
        <TouchableOpacity style={styles.logoutBtn} onPress={onLogout}>
          <Text style={styles.logoutText}>Sign Out</Text>
        </TouchableOpacity>
      </View>

      <ScrollView
        style={styles.body}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={loadAll} />}
      >
        {istMeta.isAfterCutoff && (
          <View style={styles.warningBanner}>
            <Text style={styles.warningTitle}>After {istMeta.orderCutoffTime} IST Cutoff</Text>
            <Text style={styles.warningText}>
              Tomorrow is locked for procurement. Any changes made now apply from {istMeta.earliestEditableDate}.
            </Text>
          </View>
        )}

        {wallet?.isLowBalance && (
          <TouchableOpacity style={styles.dangerBanner} onPress={() => setTab('WALLET')}>
            <Text style={styles.dangerTitle}>Low Wallet Balance ({formatRupees(wallet.balancePaise)})</Text>
            <Text style={styles.dangerText}>
              Covers less than 2 days of your subscription. Tap to recharge now.
            </Text>
          </TouchableOpacity>
        )}

        {tab === 'HOME' && (
          <View>
            {/* Streak Card */}
            <View style={styles.streakCard}>
              <Text style={styles.streakCount}>{streak} Day Delivery Streak</Text>
              <Text style={styles.streakSub}>
                {nextMilestone - streak} more days to unlock your {nextMilestone}-day milestone reward!
              </Text>
              <View style={styles.progressTrack}>
                <View
                  style={[
                    styles.progressFill,
                    { width: `${Math.min(100, (streak / nextMilestone) * 100)}%` },
                  ]}
                />
              </View>
              <View style={[styles.row, { gap: 8, marginTop: 10, flexWrap: 'wrap' }]}>
                {[7, 30, 90].map((m) => {
                  const claimed: number[] = user.streak?.claimedMilestones
                    ? JSON.parse(user.streak.claimedMilestones)
                    : [];
                  const earned = claimed.includes(m) || streak >= m;
                  return (
                    <View
                      key={m}
                      style={{
                        backgroundColor: earned ? '#34D399' : '#1E3A8A',
                        paddingHorizontal: 10,
                        paddingVertical: 4,
                        borderRadius: 12,
                      }}
                    >
                      <Text
                        style={{
                          fontSize: 11,
                          fontWeight: '700',
                          color: earned ? '#064E3B' : '#93C5FD',
                        }}
                      >
                        {earned ? `★ ${m}-Day Badge` : `${m}-Day`}
                      </Text>
                    </View>
                  );
                })}
              </View>
            </View>

            {/* Subscriptions */}
            <Text style={styles.sectionTitle}>Your Subscriptions</Text>
            {subscriptions.length === 0 ? (
              <View style={styles.card}>
                <Text style={styles.muted}>No active subscriptions yet.</Text>
                <TouchableOpacity style={styles.primaryBtn} onPress={() => setTab('CATALOGUE')}>
                  <Text style={styles.primaryBtnText}>Browse Milk & Dairy</Text>
                </TouchableOpacity>
              </View>
            ) : (
              subscriptions.map((sub) => (
                <View key={sub.id} style={styles.card}>
                  <View style={styles.rowBetween}>
                    <View>
                      <Text style={styles.cardTitle}>
                        {sub.product.name} ({sub.product.unit})
                      </Text>
                      <Text style={styles.muted}>
                        {sub.frequency} • Qty: {sub.quantity} • {formatRupees(sub.product.pricePaise * sub.quantity)}/delivery
                      </Text>
                      {sub.pausedFrom && sub.pausedTo && (
                        <Text style={styles.badgeAmber}>
                          Paused: {sub.pausedFrom} to {sub.pausedTo}
                        </Text>
                      )}
                    </View>
                  </View>

                  <View style={[styles.row, { marginTop: 12, gap: 8 }]}>
                    <TouchableOpacity style={styles.smallBtn} onPress={() => handleChangeQty(sub, -1)}>
                      <Text style={styles.smallBtnText}>- Qty</Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={styles.smallBtn} onPress={() => handleChangeQty(sub, 1)}>
                      <Text style={styles.smallBtnText}>+ Qty</Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={styles.outlineBtn} onPress={() => handleSkipTomorrow(sub.id)}>
                      <Text style={styles.outlineBtnText}>Skip Next</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.outlineBtn}
                      onPress={() => {
                        setPauseModalSub(sub);
                        setPauseFrom(istMeta.earliestEditableDate);
                        setPauseTo(istMeta.earliestEditableDate);
                      }}
                    >
                      <Text style={styles.outlineBtnText}>Vacation</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              ))
            )}

            {/* Delivery Instructions */}
            <Text style={styles.sectionTitle}>Delivery Instructions</Text>
            <View style={styles.card}>
              <View style={[styles.row, { flexWrap: 'wrap', gap: 8, marginBottom: 10 }]}>
                {INSTRUCTION_PRESETS.map((preset) => (
                  <TouchableOpacity
                    key={preset}
                    style={[
                      styles.chip,
                      instructionsText === preset && styles.chipActive,
                    ]}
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
              />
              <TouchableOpacity
                style={styles.outlineBtn}
                onPress={() => handleSaveInstructions(instructionsText)}
              >
                <Text style={styles.outlineBtnText}>Save Instructions</Text>
              </TouchableOpacity>
            </View>

            {/* Support / Complaint */}
            <TouchableOpacity style={styles.supportBtn} onPress={() => setComplaintModal(true)}>
              <Text style={styles.supportBtnText}>Report Spoilt / Missed Delivery</Text>
            </TouchableOpacity>
          </View>
        )}

        {tab === 'CATALOGUE' && (
          <View>
            <Text style={styles.sectionTitle}>Fresh Dairy Catalogue</Text>
            {products.map((p) => (
              <View key={p.id} style={styles.card}>
                <View style={styles.rowBetween}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.cardTitle}>{p.name}</Text>
                    <Text style={styles.muted}>
                      {p.unit} • {formatRupees(p.pricePaise)}
                    </Text>
                    {p.description ? <Text style={styles.desc}>{p.description}</Text> : null}
                  </View>
                </View>
                <View style={[styles.row, { marginTop: 10, gap: 10 }]}>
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
                    <Text style={styles.outlineBtnText}>+1 Add-on</Text>
                  </TouchableOpacity>
                </View>
              </View>
            ))}
          </View>
        )}

        {tab === 'CALENDAR' && (
          <View>
            <Text style={styles.sectionTitle}>Delivery Calendar (IST)</Text>
            <View style={styles.card}>
              {calendarDays.map((day) => {
                const color =
                  day.status === 'DELIVERED'
                    ? '#16A34A'
                    : day.status === 'SKIPPED' || day.status === 'PAUSED'
                    ? '#D97706'
                    : day.status === 'NOT_DELIVERED'
                    ? '#DC2626'
                    : day.status === 'SCHEDULED'
                    ? '#2563EB'
                    : '#94A3B8';
                return (
                  <View key={day.date} style={styles.calRow}>
                    <Text style={styles.calDate}>{day.date}</Text>
                    <View style={[styles.statusPill, { backgroundColor: color + '20' }]}>
                      <Text style={[styles.statusPillText, { color }]}>{day.status}</Text>
                    </View>
                  </View>
                );
              })}
            </View>
          </View>
        )}

        {tab === 'WALLET' && wallet && (
          <View>
            <View style={styles.walletHero}>
              <Text style={styles.walletLabel}>Prepaid Wallet Balance</Text>
              <Text style={styles.walletAmount}>{formatRupees(wallet.balancePaise)}</Text>
              {wallet.daysCovered !== null && (
                <Text style={styles.walletSub}>Covers ~{wallet.daysCovered} days of deliveries</Text>
              )}
            </View>

            {/* Offers */}
            {wallet.activeOffers.length > 0 && (
              <View style={styles.offerBox}>
                <Text style={styles.offerTitle}>Active Offers</Text>
                {wallet.activeOffers.map((o) => (
                  <Text key={o.id} style={styles.offerLine}>
                    • {o.title}: {o.description}
                  </Text>
                ))}
              </View>
            )}

            {/* Recharge */}
            <View style={styles.card}>
              <Text style={styles.cardTitle}>Recharge via Razorpay Test Mode</Text>
              <View style={[styles.row, { gap: 8, marginVertical: 10 }]}>
                {['500', '1000', '2000'].map((amt) => (
                  <TouchableOpacity
                    key={amt}
                    style={[
                      styles.chip,
                      rechargeAmountRupees === amt && styles.chipActive,
                    ]}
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
                  <Text style={styles.primaryBtnText}>Pay ₹{rechargeAmountRupees} (UPI / Card)</Text>
                )}
              </TouchableOpacity>
            </View>

            {/* Ledger */}
            <Text style={styles.sectionTitle}>Wallet Statement</Text>
            <View style={styles.card}>
              {wallet.transactions.map((t) => (
                <View key={t.id} style={styles.txnRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.txnDesc}>{t.description}</Text>
                    <Text style={styles.txnType}>{t.type}</Text>
                  </View>
                  <Text
                    style={[
                      styles.txnAmt,
                      { color: t.direction === 'IN' ? '#16A34A' : '#DC2626' },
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

      {/* Bottom Tabs */}
      <View style={styles.tabBar}>
        {(['HOME', 'CATALOGUE', 'CALENDAR', 'WALLET'] as const).map((t) => (
          <TouchableOpacity key={t} style={styles.tabItem} onPress={() => setTab(t)}>
            <Text style={[styles.tabText, tab === t && styles.tabTextActive]}>{t}</Text>
          </TouchableOpacity>
        ))}
      </View>

      {/* Subscribe Modal */}
      <Modal visible={!!subModalProduct} transparent animationType="slide">
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Subscribe: {subModalProduct?.name}</Text>
            <Text style={styles.muted}>Quantity per delivery: {subQty}</Text>
            <View style={[styles.row, { gap: 10, marginVertical: 10 }]}>
              <TouchableOpacity style={styles.smallBtn} onPress={() => setSubQty(Math.max(1, subQty - 1))}>
                <Text style={styles.smallBtnText}>-</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.smallBtn} onPress={() => setSubQty(subQty + 1)}>
                <Text style={styles.smallBtnText}>+</Text>
              </TouchableOpacity>
            </View>

            <Text style={styles.label}>Frequency</Text>
            <View style={[styles.row, { gap: 8, marginBottom: 12 }]}>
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

            <Text style={styles.label}>Start Date (YYYY-MM-DD, earliest {istMeta.earliestEditableDate})</Text>
            <TextInput
              style={styles.input}
              value={subStartDate}
              onChangeText={setSubStartDate}
              placeholder={istMeta.earliestEditableDate}
            />
            <View style={[styles.row, { gap: 10, marginTop: 16 }]}>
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
                <Text style={styles.primaryBtnText}>Confirm</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Vacation Pause Modal */}
      <Modal visible={!!pauseModalSub} transparent animationType="slide">
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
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
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Razorpay Test Checkout</Text>
            <Text style={styles.muted}>Order: {rzpCheckout?.razorpayOrderId}</Text>
            <Text style={styles.cardTitle}>
              Pay {rzpCheckout ? formatRupees(rzpCheckout.amountPaise) : ''}
            </Text>
            {rzpCheckout?.appliedOffer && (
              <View style={styles.offerBox}>
                <Text style={styles.offerTitle}>
                  Offer Applied: {rzpCheckout.appliedOffer.title}
                </Text>
                <Text style={styles.offerLine}>
                  You save / get bonus: {formatRupees(rzpCheckout.appliedOffer.bonusPaise)}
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
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Raise a Complaint</Text>
            <View style={[styles.row, { gap: 6, marginBottom: 12 }]}>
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
              style={[styles.input, { height: 80 }]}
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
  container: { flex: 1, backgroundColor: '#F4F7FB' },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 16,
    backgroundColor: '#0F4C81',
  },
  headerTitle: { fontSize: 18, fontWeight: '700', color: '#fff' },
  headerSub: { fontSize: 12, color: '#BFDBFE', marginTop: 2 },
  logoutBtn: { backgroundColor: '#1E3A8A', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8 },
  logoutText: { color: '#fff', fontSize: 12, fontWeight: '600' },
  body: { flex: 1, padding: 16 },
  sectionTitle: { fontSize: 16, fontWeight: '700', color: '#0F172A', marginTop: 12, marginBottom: 8 },
  card: { backgroundColor: '#fff', borderRadius: 14, padding: 14, marginBottom: 12, elevation: 1 },
  cardTitle: { fontSize: 15, fontWeight: '700', color: '#0F172A' },
  muted: { fontSize: 13, color: '#64748B', marginTop: 2 },
  desc: { fontSize: 12, color: '#475569', marginTop: 4 },
  row: { flexDirection: 'row', alignItems: 'center' },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  warningBanner: {
    backgroundColor: '#FEF3C7',
    borderLeftWidth: 4,
    borderLeftColor: '#D97706',
    padding: 12,
    borderRadius: 10,
    marginBottom: 12,
  },
  warningTitle: { fontWeight: '700', color: '#92400E', fontSize: 13 },
  warningText: { color: '#92400E', fontSize: 12, marginTop: 2 },
  dangerBanner: {
    backgroundColor: '#FEE2E2',
    borderLeftWidth: 4,
    borderLeftColor: '#DC2626',
    padding: 12,
    borderRadius: 10,
    marginBottom: 12,
  },
  dangerTitle: { fontWeight: '700', color: '#991B1B', fontSize: 13 },
  dangerText: { color: '#991B1B', fontSize: 12, marginTop: 2 },
  streakCard: { backgroundColor: '#0F4C81', borderRadius: 14, padding: 16, marginBottom: 12 },
  streakCount: { fontSize: 20, fontWeight: '800', color: '#fff' },
  streakSub: { fontSize: 12, color: '#DBEAFE', marginTop: 4 },
  progressTrack: { height: 8, backgroundColor: '#1E3A8A', borderRadius: 4, marginTop: 10 },
  progressFill: { height: 8, backgroundColor: '#34D399', borderRadius: 4 },
  primaryBtn: { backgroundColor: '#0F4C81', padding: 12, borderRadius: 10, alignItems: 'center' },
  primaryBtnText: { color: '#fff', fontWeight: '700', fontSize: 14 },
  outlineBtn: {
    borderWidth: 1,
    borderColor: '#0F4C81',
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 10,
    alignItems: 'center',
  },
  outlineBtnText: { color: '#0F4C81', fontWeight: '600', fontSize: 13 },
  smallBtn: { backgroundColor: '#E2E8F0', paddingHorizontal: 12, paddingVertical: 8, borderRadius: 8 },
  smallBtnText: { fontWeight: '700', color: '#0F172A' },
  badgeAmber: { color: '#B45309', fontSize: 12, fontWeight: '600', marginTop: 4 },
  chip: {
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 20,
    paddingHorizontal: 12,
    paddingVertical: 6,
    backgroundColor: '#fff',
  },
  chipActive: { backgroundColor: '#0F4C81', borderColor: '#0F4C81' },
  chipText: { fontSize: 12, color: '#334155', fontWeight: '600' },
  chipTextActive: { color: '#fff' },
  input: {
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    padding: 10,
    backgroundColor: '#F8FAFC',
    marginBottom: 10,
  },
  supportBtn: { padding: 14, alignItems: 'center', marginBottom: 30 },
  supportBtnText: { color: '#DC2626', fontWeight: '600', fontSize: 13 },
  calRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  calDate: { fontSize: 14, fontWeight: '600', color: '#1E293B' },
  statusPill: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 12 },
  statusPillText: { fontSize: 12, fontWeight: '700' },
  walletHero: { backgroundColor: '#0F4C81', borderRadius: 14, padding: 18, marginBottom: 12 },
  walletLabel: { color: '#BFDBFE', fontSize: 12 },
  walletAmount: { color: '#fff', fontSize: 30, fontWeight: '800', marginTop: 4 },
  walletSub: { color: '#DBEAFE', fontSize: 12, marginTop: 4 },
  offerBox: { backgroundColor: '#ECFDF5', padding: 12, borderRadius: 10, marginBottom: 12 },
  offerTitle: { color: '#065F46', fontWeight: '700', fontSize: 13 },
  offerLine: { color: '#047857', fontSize: 12, marginTop: 3 },
  txnRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  txnDesc: { fontSize: 13, fontWeight: '600', color: '#0F172A' },
  txnType: { fontSize: 11, color: '#64748B', marginTop: 2 },
  txnAmt: { fontSize: 14, fontWeight: '700' },
  tabBar: {
    flexDirection: 'row',
    backgroundColor: '#fff',
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
    paddingVertical: 10,
  },
  tabItem: { flex: 1, alignItems: 'center' },
  tabText: { fontSize: 11, fontWeight: '700', color: '#64748B' },
  tabTextActive: { color: '#0F4C81' },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'center',
    padding: 20,
  },
  modalCard: { backgroundColor: '#fff', borderRadius: 16, padding: 18 },
  modalTitle: { fontSize: 17, fontWeight: '700', marginBottom: 10, color: '#0F172A' },
  label: { fontSize: 13, fontWeight: '600', color: '#334155', marginBottom: 6 },
});
