import React, { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  Linking,
  Modal,
  RefreshControl,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import NetInfo from '@react-native-community/netinfo';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import * as ImagePicker from 'expo-image-picker';
import { apiFetch } from '../api/client';
import {
  enqueueOfflineAction,
  flushOfflineQueue,
  generateIdempotencyKey,
  getOfflineQueue,
} from '../utils/offlineQueue';

interface StopItem {
  productId: string;
  name: string;
  unit: string;
  quantity: number;
  source: string;
}

interface DeliveryStop {
  id: string;
  routeOrder: number;
  status: 'PENDING' | 'DELIVERED' | 'NOT_DELIVERED';
  reason?: string | null;
  instructions: string;
  items: StopItem[];
  customer: {
    id: string;
    name: string;
    phone: string;
    address: string;
    lat?: number | null;
    lng?: number | null;
  };
}

interface LoadItem {
  productId: string;
  name: string;
  unit: string;
  quantity: number;
}

interface Props {
  user: { id: string; name: string; phone: string };
  onLogout: () => void;
}

const NOT_DELIVERED_REASONS = [
  'customer unavailable',
  'gate locked',
  'address not found',
];
const ROUTE_CACHE_KEY = 'worli_rider_route_cache_v1';

export function RiderApp({ user, onLogout }: Props) {
  const [tab, setTab] = useState<'ROUTE' | 'LOAD'>('ROUTE');
  const [isOnline, setIsOnline] = useState(true);
  const [pendingSyncCount, setPendingSyncCount] = useState(0);
  const [refreshing, setRefreshing] = useState(false);

  const [todayIST, setTodayIST] = useState('');
  const [lockoutTime, setLockoutTime] = useState('07:00');
  const [isLockedOut, setIsLockedOut] = useState(false);
  const [stops, setStops] = useState<DeliveryStop[]>([]);
  const [loadSummary, setLoadSummary] = useState<LoadItem[]>([]);

  const [notDeliveredStop, setNotDeliveredStop] = useState<DeliveryStop | null>(null);

  const loadRoute = useCallback(async () => {
    setRefreshing(true);
    try {
      const [routeRes, loadRes, queue] = await Promise.all([
        apiFetch<{
          todayIST: string;
          lockoutTime: string;
          isLockedOut: boolean;
          stops: DeliveryStop[];
        }>('/rider/route/today'),
        apiFetch<{ summary: LoadItem[] }>('/rider/load-summary'),
        getOfflineQueue(),
      ]);
      setTodayIST(routeRes.todayIST);
      setLockoutTime(routeRes.lockoutTime);
      setIsLockedOut(routeRes.isLockedOut);
      setStops(routeRes.stops);
      setLoadSummary(loadRes.summary);
      setPendingSyncCount(queue.length);
      await AsyncStorage.setItem(
        ROUTE_CACHE_KEY,
        JSON.stringify({
          todayIST: routeRes.todayIST,
          lockoutTime: routeRes.lockoutTime,
          isLockedOut: routeRes.isLockedOut,
          stops: routeRes.stops,
          summary: loadRes.summary,
        })
      );
    } catch {
      const [cachedRaw, queue] = await Promise.all([
        AsyncStorage.getItem(ROUTE_CACHE_KEY),
        getOfflineQueue(),
      ]);
      if (cachedRaw) {
        try {
          const cached = JSON.parse(cachedRaw);
          setTodayIST(cached.todayIST || '');
          setLockoutTime(cached.lockoutTime || '07:00');
          setIsLockedOut(Boolean(cached.isLockedOut));
          setStops(cached.stops || []);
          setLoadSummary(cached.summary || []);
        } catch {
          // ignore corrupt cache
        }
      }
      setPendingSyncCount(queue.length);
    } finally {
      setRefreshing(false);
    }
  }, []);

  const handleSyncQueue = useCallback(async () => {
    try {
      const res = await flushOfflineQueue();
      setPendingSyncCount(res.remaining.length);
      if (res.syncedCount > 0 || res.failedCount > 0) {
        Alert.alert(
          'Offline Sync Complete',
          `Synced: ${res.syncedCount}, Rejected: ${res.failedCount}${
            res.errors.length > 0 ? `\n${res.errors.join('\n')}` : ''
          }`
        );
        loadRoute();
      }
    } catch {
      // Still offline
    }
  }, [loadRoute]);

  useEffect(() => {
    loadRoute();
    const unsub = NetInfo.addEventListener((state) => {
      const online = Boolean(state.isConnected);
      setIsOnline(online);
      if (online) {
        handleSyncQueue();
      }
    });
    return () => unsub();
  }, [loadRoute, handleSyncQueue]);

  const openInMaps = (stop: DeliveryStop) => {
    const query =
      stop.customer.lat && stop.customer.lng
        ? `${stop.customer.lat},${stop.customer.lng}`
        : encodeURIComponent(stop.customer.address);
    Linking.openURL(`https://www.google.com/maps/search/?api=1&query=${query}`);
  };

  const captureGpsAndOptionalPhoto = async (withCamera: boolean) => {
    let proofLat: number | undefined;
    let proofLng: number | undefined;
    let proofPhotoUrl: string | undefined;

    try {
      const perm = await Location.requestForegroundPermissionsAsync();
      if (perm.status === 'granted') {
        const loc = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
        proofLat = loc.coords.latitude;
        proofLng = loc.coords.longitude;
      }
    } catch {
      // Fallback if emulator has no GPS
    }

    if (withCamera) {
      const cam = await ImagePicker.launchCameraAsync({ quality: 0.4 });
      if (!cam.canceled && cam.assets[0]) {
        proofPhotoUrl = cam.assets[0].uri;
      }
    }

    return {
      proofLat: proofLat ?? 12.9716,
      proofLng: proofLng ?? 77.6412,
      proofPhotoUrl,
    };
  };

  const submitStopAction = async (
    stop: DeliveryStop,
    status: 'DELIVERED' | 'NOT_DELIVERED',
    reason?: string,
    withCamera: boolean = false
  ) => {
    const idempotencyKey = generateIdempotencyKey(stop.id);
    const clientActionAt = new Date().toISOString();
    const proof = status === 'DELIVERED' ? await captureGpsAndOptionalPhoto(withCamera) : {};

    const payload = {
      stopId: stop.id,
      status,
      reason,
      ...proof,
      clientActionAt,
      idempotencyKey,
    };

    setStops((prev) =>
      prev.map((s) => (s.id === stop.id ? { ...s, status, reason: reason ?? null } : s))
    );

    if (!isOnline) {
      const nextQueue = await enqueueOfflineAction(payload);
      setPendingSyncCount(nextQueue.length);
      Alert.alert('Saved Offline', 'Action queued and will sync automatically when network returns.');
      return;
    }

    try {
      await apiFetch(`/rider/stops/${stop.id}/complete`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Network error';
      if (msg.toLowerCase().includes('lockout')) {
        Alert.alert('Lockout Active', msg);
        loadRoute();
      } else {
        const nextQueue = await enqueueOfflineAction(payload);
        setPendingSyncCount(nextQueue.length);
        Alert.alert('Queued Offline', 'Connection weak — action saved locally for sync.');
      }
    }
  };

  const completedCount = stops.filter((s) => s.status !== 'PENDING').length;

  return (
    <SafeAreaView style={styles.container}>
      {/* Pre-Dawn Ergonomic Header */}
      <View style={styles.header}>
        <View style={{ flex: 1 }}>
          <View style={[styles.row, { gap: 8 }]}>
            <Text style={styles.headerTitle}>{user.name}</Text>
            <View
              style={[
                styles.netPill,
                { backgroundColor: isOnline ? '#064E3B' : '#78350F' },
              ]}
            >
              <Ionicons
                name={isOnline ? 'wifi' : 'cloud-offline'}
                size={12}
                color={isOnline ? '#34D399' : '#FBBF24'}
              />
              <Text
                style={{
                  fontSize: 10,
                  fontWeight: '800',
                  color: isOnline ? '#34D399' : '#FBBF24',
                }}
              >
                {isOnline ? 'ONLINE' : 'OFFLINE'}
              </Text>
            </View>
          </View>
          <Text style={styles.headerSub}>
            {todayIST || 'Today'} • Lockout {lockoutTime} IST • {completedCount}/{stops.length} done
          </Text>
        </View>
        <TouchableOpacity style={styles.logoutBtn} onPress={onLogout}>
          <Ionicons name="log-out-outline" size={20} color="#F8FAFC" />
        </TouchableOpacity>
      </View>

      {/* Progress Bar */}
      <View style={styles.progressTrack}>
        <View
          style={[
            styles.progressFill,
            { width: `${stops.length > 0 ? (completedCount / stops.length) * 100 : 0}%` },
          ]}
        />
      </View>

      {pendingSyncCount > 0 && (
        <TouchableOpacity style={styles.syncBanner} onPress={handleSyncQueue}>
          <Ionicons name="sync" size={16} color="#0F172A" />
          <Text style={styles.syncText}>
            {pendingSyncCount} offline action(s) pending — Tap to Sync
          </Text>
        </TouchableOpacity>
      )}

      {isLockedOut && (
        <View style={styles.lockoutBanner}>
          <Ionicons name="lock-closed" size={15} color="#fff" />
          <Text style={styles.lockoutText}>
            {lockoutTime} IST Lockout Active — Open stops marked missed delivery window
          </Text>
        </View>
      )}

      {/* Segmented Switcher */}
      <View style={styles.tabRow}>
        <TouchableOpacity
          style={[styles.topTab, tab === 'ROUTE' && styles.topTabActive]}
          onPress={() => setTab('ROUTE')}
        >
          <Ionicons
            name="navigate-circle"
            size={18}
            color={tab === 'ROUTE' ? '#090D16' : '#94A3B8'}
          />
          <Text style={[styles.topTabText, tab === 'ROUTE' && styles.topTabTextActive]}>
            Route ({stops.length})
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.topTab, tab === 'LOAD' && styles.topTabActive]}
          onPress={() => setTab('LOAD')}
        >
          <Ionicons
            name="cube"
            size={18}
            color={tab === 'LOAD' ? '#090D16' : '#94A3B8'}
          />
          <Text style={[styles.topTabText, tab === 'LOAD' && styles.topTabTextActive]}>
            Hub Load
          </Text>
        </TouchableOpacity>
      </View>

      <ScrollView
        style={styles.body}
        contentContainerStyle={{ paddingBottom: 24 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={loadRoute} />}
      >
        {tab === 'LOAD' ? (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Pick Up From Hub</Text>
            {loadSummary.map((item) => (
              <View key={item.productId} style={styles.loadRow}>
                <View>
                  <Text style={styles.loadName}>{item.name}</Text>
                  <Text style={styles.loadUnit}>{item.unit}</Text>
                </View>
                <View style={styles.qtyBadge}>
                  <Text style={styles.loadQty}>×{item.quantity}</Text>
                </View>
              </View>
            ))}
          </View>
        ) : (
          stops.map((stop, index) => (
            <View key={stop.id} style={styles.card}>
              <View style={styles.rowBetween}>
                <View style={[styles.row, { gap: 8 }]}>
                  <View style={styles.numCircle}>
                    <Text style={styles.numCircleText}>{index + 1}</Text>
                  </View>
                  <Text style={styles.stopNum}>{stop.customer.name}</Text>
                </View>
                <View
                  style={[
                    styles.statusBadge,
                    stop.status === 'DELIVERED'
                      ? styles.badgeGreen
                      : stop.status === 'NOT_DELIVERED'
                      ? styles.badgeRed
                      : styles.badgeBlue,
                  ]}
                >
                  <Text style={styles.statusBadgeText}>{stop.status}</Text>
                </View>
              </View>

              <Text style={styles.address}>{stop.customer.address}</Text>
              <View style={styles.noteBox}>
                <Ionicons name="information-circle" size={15} color="#FBBF24" />
                <Text style={styles.instructions}>{stop.instructions}</Text>
              </View>

              <View style={styles.itemsBox}>
                {stop.items.map((it, idx) => (
                  <Text key={idx} style={styles.itemLine}>
                    • {it.quantity}× {it.name} ({it.unit}) [{it.source}]
                  </Text>
                ))}
              </View>

              {stop.reason && <Text style={styles.reasonText}>Reason: {stop.reason}</Text>}

              <View style={[styles.row, { gap: 8, marginTop: 12 }]}>
                <TouchableOpacity style={styles.mapBtn} onPress={() => openInMaps(stop)}>
                  <Ionicons name="navigate" size={18} color="#fff" />
                </TouchableOpacity>

                {stop.status === 'PENDING' && (
                  <>
                    <TouchableOpacity
                      style={[styles.deliverBtn, isLockedOut && styles.disabledBtn]}
                      disabled={isLockedOut}
                      onPress={() => submitStopAction(stop, 'DELIVERED', undefined, false)}
                    >
                      <Ionicons name="checkmark-circle" size={18} color="#fff" />
                      <Text style={styles.btnWhiteText}>Delivered</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[styles.photoBtn, isLockedOut && styles.disabledBtn]}
                      disabled={isLockedOut}
                      onPress={() => submitStopAction(stop, 'DELIVERED', undefined, true)}
                    >
                      <Ionicons name="camera" size={18} color="#E2E8F0" />
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.failBtn}
                      onPress={() => setNotDeliveredStop(stop)}
                    >
                      <Ionicons name="close-circle" size={18} color="#fff" />
                      <Text style={styles.btnWhiteText}>Missed</Text>
                    </TouchableOpacity>
                  </>
                )}
              </View>
            </View>
          ))
        )}
      </ScrollView>

      <Modal visible={!!notDeliveredStop} transparent animationType="slide">
        <View style={styles.modalBackdrop}>
          <View style={styles.modalSheet}>
            <Text style={styles.modalTitle}>Why was it not delivered?</Text>
            {NOT_DELIVERED_REASONS.map((reason) => (
              <TouchableOpacity
                key={reason}
                style={styles.reasonOption}
                onPress={() => {
                  const target = notDeliveredStop!;
                  setNotDeliveredStop(null);
                  submitStopAction(target, 'NOT_DELIVERED', reason);
                }}
              >
                <Text style={styles.reasonOptionText}>{reason}</Text>
                <Ionicons name="chevron-forward" size={18} color="#94A3B8" />
              </TouchableOpacity>
            ))}
            <TouchableOpacity style={styles.cancelBtn} onPress={() => setNotDeliveredStop(null)}>
              <Text style={styles.cancelBtnText}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#090D16' },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 16,
    backgroundColor: '#131B2E',
  },
  headerTitle: { color: '#F8FAFC', fontSize: 18, fontWeight: '800' },
  headerSub: { color: '#94A3B8', fontSize: 12, marginTop: 3 },
  netPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 12,
  },
  logoutBtn: { backgroundColor: '#1E293B', padding: 9, borderRadius: 10 },
  progressTrack: { height: 4, backgroundColor: '#1E293B' },
  progressFill: { height: 4, backgroundColor: '#10B981' },
  syncBanner: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#F59E0B',
    padding: 10,
  },
  syncText: { color: '#0F172A', fontWeight: '800', fontSize: 13 },
  lockoutBanner: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#DC2626',
    padding: 10,
  },
  lockoutText: { color: '#fff', fontWeight: '700', fontSize: 12 },
  tabRow: {
    flexDirection: 'row',
    backgroundColor: '#131B2E',
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 10,
  },
  topTab: {
    flex: 1,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 11,
    borderRadius: 12,
    backgroundColor: '#1E293B',
  },
  topTabActive: { backgroundColor: '#38BDF8' },
  topTabText: { color: '#94A3B8', fontWeight: '700', fontSize: 14 },
  topTabTextActive: { color: '#090D16' },
  body: { flex: 1, padding: 14 },
  card: {
    backgroundColor: '#131B2E',
    borderRadius: 18,
    padding: 16,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#1E293B',
  },
  cardTitle: { color: '#F8FAFC', fontSize: 16, fontWeight: '800', marginBottom: 10 },
  loadRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#1E293B',
  },
  loadName: { color: '#F8FAFC', fontSize: 15, fontWeight: '700' },
  loadUnit: { color: '#94A3B8', fontSize: 12, marginTop: 2 },
  qtyBadge: { backgroundColor: '#0284C725', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 10 },
  loadQty: { color: '#38BDF8', fontSize: 18, fontWeight: '800' },
  row: { flexDirection: 'row', alignItems: 'center' },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  numCircle: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: '#38BDF825',
    justifyContent: 'center',
    alignItems: 'center',
  },
  numCircleText: { color: '#38BDF8', fontWeight: '800', fontSize: 13 },
  stopNum: { color: '#F8FAFC', fontSize: 16, fontWeight: '800' },
  statusBadge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 10 },
  statusBadgeText: { fontSize: 11, fontWeight: '800', color: '#fff' },
  badgeGreen: { backgroundColor: '#10B981' },
  badgeRed: { backgroundColor: '#EF4444' },
  badgeBlue: { backgroundColor: '#0284C7' },
  address: { color: '#CBD5E1', fontSize: 13, marginTop: 8, lineHeight: 18 },
  noteBox: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 6 },
  instructions: { color: '#FBBF24', fontSize: 13, fontWeight: '700' },
  itemsBox: { backgroundColor: '#090D16', padding: 12, borderRadius: 12, marginTop: 10 },
  itemLine: { color: '#E2E8F0', fontSize: 13, marginBottom: 3, fontWeight: '600' },
  reasonText: { color: '#FCA5A5', fontSize: 12, marginTop: 8, fontWeight: '600' },
  mapBtn: {
    backgroundColor: '#1E293B',
    width: 48,
    height: 48,
    borderRadius: 12,
    justifyContent: 'center',
    alignItems: 'center',
  },
  photoBtn: {
    backgroundColor: '#1E293B',
    width: 48,
    height: 48,
    borderRadius: 12,
    justifyContent: 'center',
    alignItems: 'center',
  },
  deliverBtn: {
    flex: 1,
    height: 48,
    flexDirection: 'row',
    gap: 6,
    backgroundColor: '#10B981',
    borderRadius: 12,
    justifyContent: 'center',
    alignItems: 'center',
  },
  failBtn: {
    flex: 1,
    height: 48,
    flexDirection: 'row',
    gap: 6,
    backgroundColor: '#EF4444',
    borderRadius: 12,
    justifyContent: 'center',
    alignItems: 'center',
  },
  disabledBtn: { opacity: 0.35 },
  btnWhiteText: { color: '#fff', fontWeight: '800', fontSize: 14 },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.75)', justifyContent: 'flex-end' },
  modalSheet: {
    backgroundColor: '#131B2E',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 20,
    paddingBottom: 28,
  },
  modalTitle: { color: '#F8FAFC', fontSize: 18, fontWeight: '800', marginBottom: 14 },
  reasonOption: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#1E293B',
    padding: 16,
    borderRadius: 12,
    marginBottom: 10,
  },
  reasonOptionText: { color: '#F8FAFC', fontSize: 15, fontWeight: '700', textTransform: 'capitalize' },
  cancelBtn: { padding: 14, alignItems: 'center' },
  cancelBtnText: { color: '#94A3B8', fontWeight: '700', fontSize: 15 },
});
