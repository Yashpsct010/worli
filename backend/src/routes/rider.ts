import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../prisma';
import { AuthenticatedRequest, requireAuth, requireRole } from '../middleware/auth';
import { getISTDateString, isAfterLockoutIST } from '../utils/ist';
import { getAppSettings } from '../services/settingsService';
import {
  enforceRiderLockoutSweep,
  processStopAction,
  StopItem,
  syncStopsForDate,
} from '../services/routeService';

const router = Router();

router.use(requireAuth, requireRole('RIDER'));

router.get('/route/today', async (req: AuthenticatedRequest, res) => {
  const riderId = req.user!.userId;
  const today = getISTDateString();

  await syncStopsForDate(today);
  const lockout = await enforceRiderLockoutSweep(today);
  const settings = await getAppSettings();

  const stops = await prisma.deliveryStop.findMany({
    where: { riderId, deliveryDate: today },
    include: {
      customer: {
        select: { id: true, name: true, phone: true, address: true, lat: true, lng: true },
      },
    },
    orderBy: { routeOrder: 'asc' },
  });

  res.json({
    todayIST: today,
    lockoutTime: settings.riderLockoutTime,
    isLockedOut: isAfterLockoutIST(settings.riderLockoutTime),
    lockoutSweepCount: lockout.updatedCount,
    stops: stops.map((s) => ({
      ...s,
      items: JSON.parse(s.itemsJson) as StopItem[],
    })),
  });
});

router.get('/load-summary', async (req: AuthenticatedRequest, res) => {
  const riderId = req.user!.userId;
  const today = getISTDateString();
  await syncStopsForDate(today);

  const stops = await prisma.deliveryStop.findMany({
    where: { riderId, deliveryDate: today },
  });

  const totals = new Map<string, { productId: string; name: string; unit: string; quantity: number }>();

  for (const stop of stops) {
    const items = JSON.parse(stop.itemsJson) as StopItem[];
    for (const item of items) {
      const prev = totals.get(item.productId);
      if (prev) {
        prev.quantity += item.quantity;
      } else {
        totals.set(item.productId, {
          productId: item.productId,
          name: item.name,
          unit: item.unit,
          quantity: item.quantity,
        });
      }
    }
  }

  res.json({
    todayIST: today,
    totalStops: stops.length,
    summary: Array.from(totals.values()),
  });
});

const stopActionSchema = z.object({
  status: z.enum(['DELIVERED', 'NOT_DELIVERED']),
  reason: z.string().optional(),
  proofLat: z.number().optional(),
  proofLng: z.number().optional(),
  proofPhotoUrl: z.string().optional(),
  clientActionAt: z.string().optional(),
  idempotencyKey: z.string().min(6),
});

router.post('/stops/:id/complete', async (req: AuthenticatedRequest, res) => {
  const parsed = stopActionSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid stop action payload' });
    return;
  }

  try {
    const result = await processStopAction({
      stopId: String(req.params.id),
      riderId: req.user!.userId,
      ...parsed.data,
    });
    res.json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unknown error';
    if (msg === 'STOP_NOT_FOUND') {
      res.status(404).json({ error: 'Stop not found' });
      return;
    }
    if (msg === 'FORBIDDEN_STOP') {
      res.status(403).json({ error: 'Stop is not assigned to you' });
      return;
    }
    if (msg === 'REASON_REQUIRED') {
      res.status(400).json({ error: 'A reason is required for Not Delivered' });
      return;
    }
    if (msg.startsWith('LOCKOUT_ACTIVE:')) {
      res.status(403).json({ error: msg.replace('LOCKOUT_ACTIVE:', '') });
      return;
    }
    res.status(500).json({ error: msg });
  }
});

const syncBatchSchema = z.object({
  actions: z.array(
    stopActionSchema.extend({
      stopId: z.string().min(1),
    })
  ),
});

router.post('/stops/sync', async (req: AuthenticatedRequest, res) => {
  const parsed = syncBatchSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid sync batch payload' });
    return;
  }

  const results: Array<{
    idempotencyKey: string;
    stopId: string;
    ok: boolean;
    duplicate?: boolean;
    error?: string;
  }> = [];

  for (const action of parsed.data.actions) {
    try {
      const outcome = await processStopAction({
        ...action,
        riderId: req.user!.userId,
      });
      results.push({
        idempotencyKey: action.idempotencyKey,
        stopId: action.stopId,
        ok: true,
        duplicate: outcome.duplicate,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sync failed';
      results.push({
        idempotencyKey: action.idempotencyKey,
        stopId: action.stopId,
        ok: false,
        error: msg.replace('LOCKOUT_ACTIVE:', ''),
      });
    }
  }

  res.json({ results });
});

export default router;
