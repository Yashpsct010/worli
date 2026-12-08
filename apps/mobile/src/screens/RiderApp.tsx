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
      // Load cached route when offline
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

    // Optimistically update local UI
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

  return (
    <SafeAreaView style={styles.container}>
      {/* High-contrast Rider Header */}
      <View style={styles.header}>
        <View>
          <Text style={styles.headerTitle}>Rider: {user.name}</Text>
          <Text style={styles.headerSub}>
            {todayIST || 'Today'} • Lockout {lockoutTime} IST • {isOnline ? 'ONLINE' : 'OFFLINE'}
          </Text>
        </View>
        <TouchableOpacity style={styles.logoutBtn} onPress={onLogout}>
          <Text style={styles.logoutText}>Sign Out</Text>
        </TouchableOpacity>
      </View>

      {pendingSyncCount > 0 && (
        <TouchableOpacity style={styles.syncBanner} onPress={handleSyncQueue}>
          <Text style={styles.syncText}>
            {pendingSyncCount} offline action(s) pending sync — Tap to Sync Now
          </Text>
        </TouchableOpacity>
      )}

      {isLockedOut && (
        <View style={styles.lockoutBanner}>
          <Text style={styles.lockoutText}>
            7:00 AM IST Lockout Active — Open stops marked Not Delivered (missed delivery window).
          </Text>
        </View>
      )}

      <View style={styles.tabRow}>
        <TouchableOpacity
          style={[styles.topTab, tab === 'ROUTE' && styles.topTabActive]}
          onPress={() => setTab('ROUTE')}
        >
          <Text style={[styles.topTabText, tab === 'ROUTE' && styles.topTabTextActive]}>
            Route ({stops.length})
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.topTab, tab === 'LOAD' && styles.topTabActive]}
          onPress={() => setTab('LOAD')}
        >
          <Text style={[styles.topTabText, tab === 'LOAD' && styles.topTabTextActive]}>
            Hub Load Summary
          </Text>
        </TouchableOpacity>
      </View>

      <ScrollView
        style={styles.body}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={loadRoute} />}
      >
        {tab === 'LOAD' ? (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Pick Up From Hub</Text>
            {loadSummary.map((item) => (
              <View key={item.productId} style={styles.loadRow}>
                <Text style={styles.loadName}>
                  {item.name} ({item.unit})
                </Text>
                <Text style={styles.loadQty}>× {item.quantity}</Text>
              </View>
            ))}
          </View>
        ) : (
          stops.map((stop, index) => (
            <View key={stop.id} style={styles.card}>
              <View style={styles.rowBetween}>
                <Text style={styles.stopNum}>
                  #{index + 1} • {stop.customer.name}
                </Text>
                <Text
                  style={[
                    styles.statusBadge,
                    stop.status === 'DELIVERED'
                      ? styles.badgeGreen
                      : stop.status === 'NOT_DELIVERED'
                      ? styles.badgeRed
                      : styles.badgeBlue,
                  ]}
                >
                  {stop.status}
                </Text>
              </View>

              <Text style={styles.address}>{stop.customer.address}</Text>
              <Text style={styles.instructions}>Note: {stop.instructions}</Text>

              <View style={styles.itemsBox}>
                {stop.items.map((it, idx) => (
                  <Text key={idx} style={styles.itemLine}>
                    • {it.quantity}× {it.name} ({it.unit}) [{it.source}]
                  </Text>
                ))}
              </View>

              {stop.reason && <Text style={styles.reasonText}>Reason: {stop.reason}</Text>}

              <View style={[styles.row, { gap: 8, marginTop: 10 }]}>
                <TouchableOpacity style={styles.mapBtn} onPress={() => openInMaps(stop)}>
                  <Text style={styles.mapBtnText}>Maps</Text>
                </TouchableOpacity>

                {stop.status === 'PENDING' && (
                  <>
                    <TouchableOpacity
                      style={[styles.deliverBtn, isLockedOut && styles.disabledBtn]}
                      disabled={isLockedOut}
                      onPress={() => submitStopAction(stop, 'DELIVERED', undefined, false)}
                    >
                      <Text style={styles.btnWhiteText}>Delivered (GPS)</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[styles.mapBtn, isLockedOut && styles.disabledBtn]}
                      disabled={isLockedOut}
                      onPress={() => submitStopAction(stop, 'DELIVERED', undefined, true)}
                    >
                      <Text style={styles.mapBtnText}>Photo</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[styles.failBtn]}
                      onPress={() => setNotDeliveredStop(stop)}
                    >
                      <Text style={styles.btnWhiteText}>Not Delivered</Text>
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
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Select Reason</Text>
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
              </TouchableOpacity>
            ))}
            <TouchableOpacity
              style={styles.cancelBtn}
              onPress={() => setNotDeliveredStop(null)}
            >
              <Text style={styles.cancelBtnText}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0F172A' },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 16,
    backgroundColor: '#1E293B',
  },
  headerTitle: { color: '#F8FAFC', fontSize: 18, fontWeight: '800' },
  headerSub: { color: '#94A3B8', fontSize: 12, marginTop: 2 },
  logoutBtn: { backgroundColor: '#334155', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8 },
  logoutText: { color: '#F8FAFC', fontSize: 12, fontWeight: '600' },
  syncBanner: { backgroundColor: '#F59E0B', padding: 10 },
  syncText: { color: '#0F172A', fontWeight: '800', fontSize: 13, textAlign: 'center' },
  lockoutBanner: { backgroundColor: '#DC2626', padding: 10 },
  lockoutText: { color: '#fff', fontWeight: '700', fontSize: 12, textAlign: 'center' },
  tabRow: { flexDirection: 'row', backgroundColor: '#1E293B', paddingHorizontal: 16, paddingBottom: 10, gap: 10 },
  topTab: { flex: 1, paddingVertical: 10, borderRadius: 10, backgroundColor: '#334155', alignItems: 'center' },
  topTabActive: { backgroundColor: '#38BDF8' },
  topTabText: { color: '#CBD5E1', fontWeight: '700' },
  topTabTextActive: { color: '#0F172A' },
  body: { flex: 1, padding: 14 },
  card: { backgroundColor: '#1E293B', borderRadius: 14, padding: 14, marginBottom: 12 },
  cardTitle: { color: '#F8FAFC', fontSize: 16, fontWeight: '700', marginBottom: 10 },
  loadRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#334155',
  },
  loadName: { color: '#E2E8F0', fontSize: 15, fontWeight: '600' },
  loadQty: { color: '#38BDF8', fontSize: 18, fontWeight: '800' },
  row: { flexDirection: 'row', alignItems: 'center' },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  stopNum: { color: '#F8FAFC', fontSize: 16, fontWeight: '800' },
  statusBadge: { fontSize: 11, fontWeight: '800', paddingHorizontal: 8, paddingVertical: 4, borderRadius: 8 },
  badgeGreen: { backgroundColor: '#16A34A', color: '#fff' },
  badgeRed: { backgroundColor: '#DC2626', color: '#fff' },
  badgeBlue: { backgroundColor: '#0284C7', color: '#fff' },
  address: { color: '#CBD5E1', fontSize: 13, marginTop: 6 },
  instructions: { color: '#FBBF24', fontSize: 13, fontWeight: '600', marginTop: 4 },
  itemsBox: { backgroundColor: '#0F172A', padding: 10, borderRadius: 8, marginTop: 8 },
  itemLine: { color: '#E2E8F0', fontSize: 13, marginBottom: 2 },
  reasonText: { color: '#FCA5A5', fontSize: 12, marginTop: 6 },
  mapBtn: { backgroundColor: '#475569', paddingHorizontal: 14, paddingVertical: 12, borderRadius: 10 },
  mapBtnText: { color: '#fff', fontWeight: '700' },
  deliverBtn: { flex: 1, backgroundColor: '#16A34A', paddingVertical: 12, borderRadius: 10, alignItems: 'center' },
  failBtn: { flex: 1, backgroundColor: '#DC2626', paddingVertical: 12, borderRadius: 10, alignItems: 'center' },
  disabledBtn: { opacity: 0.4 },
  btnWhiteText: { color: '#fff', fontWeight: '800', fontSize: 13 },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.7)', justifyContent: 'center', padding: 20 },
  modalCard: { backgroundColor: '#1E293B', borderRadius: 16, padding: 18 },
  modalTitle: { color: '#F8FAFC', fontSize: 18, fontWeight: '800', marginBottom: 12 },
  reasonOption: { backgroundColor: '#334155', padding: 14, borderRadius: 10, marginBottom: 10 },
  reasonOptionText: { color: '#F8FAFC', fontSize: 15, fontWeight: '600' },
  cancelBtn: { padding: 12, alignItems: 'center' },
  cancelBtnText: { color: '#94A3B8', fontWeight: '700' },
});
