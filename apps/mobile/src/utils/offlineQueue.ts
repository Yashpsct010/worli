import AsyncStorage from '@react-native-async-storage/async-storage';
import { apiFetch } from '../api/client';

const QUEUE_KEY = 'worli_rider_offline_queue_v1';

export interface OfflineStopAction {
  idempotencyKey: string;
  stopId: string;
  status: 'DELIVERED' | 'NOT_DELIVERED';
  reason?: string;
  proofLat?: number;
  proofLng?: number;
  proofPhotoUrl?: string;
  clientActionAt: string;
}

export function generateIdempotencyKey(stopId: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `offline_${stopId}_${Date.now()}_${rand}`;
}

export async function getOfflineQueue(): Promise<OfflineStopAction[]> {
  const raw = await AsyncStorage.getItem(QUEUE_KEY);
  if (!raw) return [];
  try {
    return JSON.parse(raw) as OfflineStopAction[];
  } catch {
    return [];
  }
}

export async function enqueueOfflineAction(action: OfflineStopAction): Promise<OfflineStopAction[]> {
  const queue = await getOfflineQueue();
  // Avoid queueing duplicate action for same stopId if one is already pending
  const filtered = queue.filter((a) => a.stopId !== action.stopId);
  const next = [...filtered, action];
  await AsyncStorage.setItem(QUEUE_KEY, JSON.stringify(next));
  return next;
}

export async function flushOfflineQueue(): Promise<{
  syncedCount: number;
  failedCount: number;
  remaining: OfflineStopAction[];
  errors: string[];
}> {
  const queue = await getOfflineQueue();
  if (queue.length === 0) {
    return { syncedCount: 0, failedCount: 0, remaining: [], errors: [] };
  }

  const resp = await apiFetch<{
    results: Array<{
      idempotencyKey: string;
      stopId: string;
      ok: boolean;
      duplicate?: boolean;
      error?: string;
    }>;
  }>('/rider/stops/sync', {
    method: 'POST',
    body: JSON.stringify({ actions: queue }),
  });

  const succeededKeys = new Set(resp.results.filter((r) => r.ok).map((r) => r.idempotencyKey));
  const errors = resp.results.filter((r) => !r.ok && r.error).map((r) => r.error!);
  // Drop both succeeded and permanently rejected (e.g. lockout) items so queue doesn't spin forever
  const remaining: OfflineStopAction[] = [];
  await AsyncStorage.setItem(QUEUE_KEY, JSON.stringify(remaining));

  return {
    syncedCount: succeededKeys.size,
    failedCount: resp.results.length - succeededKeys.size,
    remaining,
    errors,
  };
}
