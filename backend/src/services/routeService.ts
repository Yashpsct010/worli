import { PrismaClient } from '@prisma/client';
import { prisma as defaultPrisma } from '../prisma';
import {
  doesSubscriptionDeliverOnDate,
  getISTDateString,
  getISTMinutesOfDay,
  isAfterLockoutIST,
  parseHHMMToMinutes,
} from '../utils/ist';
import { getAppSettings } from './settingsService';
import { applyWalletTransaction } from './walletService';
import { recordDeliverySuccessForStreak, resetStreakOnFailure } from './streakService';

export interface StopItem {
  productId: string;
  name: string;
  unit: string;
  quantity: number;
  pricePaise: number;
  source: 'SUBSCRIPTION' | 'ADDON';
  offerId?: string;
  discountPaise?: number;
}

/**
 * Computes scheduled items for a customer on a given YYYY-MM-DD date in IST.
 * Respects subscription frequency, vacation pauses, SKIP/QTY_CHANGE overrides, and add-ons.
 */
export async function computeCustomerItemsForDate(
  userId: string,
  dateStr: string,
  db: PrismaClient = defaultPrisma
): Promise<{ items: StopItem[]; totalPaise: number }> {
  const subscriptions = await db.subscription.findMany({
    where: { userId, status: 'ACTIVE' },
    include: {
      product: true,
      overrides: { where: { date: dateStr } },
    },
  });

  const items: StopItem[] = [];

  for (const sub of subscriptions) {
    if (!sub.product.isActive) continue;
    if (!doesSubscriptionDeliverOnDate(sub, dateStr)) continue;

    const override = sub.overrides[0];
    if (override?.type === 'SKIP') continue;

    const qty = override?.type === 'QTY_CHANGE' && override.quantity ? override.quantity : sub.quantity;
    if (qty <= 0) continue;

    items.push({
      productId: sub.productId,
      name: sub.product.name,
      unit: sub.product.unit,
      quantity: qty,
      pricePaise: sub.product.pricePaise,
      source: 'SUBSCRIPTION',
    });
  }

  const addons = await db.addonOrder.findMany({
    where: {
      userId,
      deliveryDate: dateStr,
      status: { not: 'CANCELLED' },
    },
    include: { product: true },
  });

  for (const addon of addons) {
    if (!addon.product.isActive || addon.quantity <= 0) continue;
    items.push({
      productId: addon.productId,
      name: addon.product.name,
      unit: addon.product.unit,
      quantity: addon.quantity,
      pricePaise: addon.pricePaise,
      source: 'ADDON',
    });
  }

  // Apply active NEW_SUBSCRIBER_FLAT_PRICE offer to the first subscription unit if eligible
  const subItem = items.find((i) => i.source === 'SUBSCRIPTION');
  if (subItem) {
    const flatOffer = await db.offer.findFirst({
      where: {
        isActive: true,
        type: 'NEW_SUBSCRIBER_FLAT_PRICE',
        startDate: { lte: dateStr },
        endDate: { gte: dateStr },
      },
      orderBy: { createdAt: 'desc' },
    });

    if (flatOffer && subItem.pricePaise > flatOffer.valuePaise) {
      const usedCount = await db.offerUsage.count({
        where: { offerId: flatOffer.id, userId },
      });
      const deliveredCount = await db.deliveryStop.count({
        where: { customerId: userId, status: 'DELIVERED' },
      });
      const eligible =
        usedCount < flatOffer.maxUsesPerUser &&
        (flatOffer.eligibility !== 'NEW_SUBSCRIBER' || deliveredCount < flatOffer.maxUsesPerUser);

      if (eligible) {
        const discountPaise = subItem.pricePaise - flatOffer.valuePaise;
        subItem.offerId = flatOffer.id;
        subItem.discountPaise = discountPaise;
      }
    }
  }

  const totalPaise = items.reduce(
    (sum, item) => sum + item.pricePaise * item.quantity - (item.discountPaise || 0),
    0
  );
  return { items, totalPaise };
}

/**
 * Synchronizes PENDING DeliveryStop rows for a specific date from subscriptions + overrides + add-ons.
 * Ensures that if a customer skips tomorrow, their stop is removed from the rider's route.
 */
export async function syncStopsForDate(dateStr: string, db: PrismaClient = defaultPrisma) {
  const customers = await db.user.findMany({
    where: { role: 'CONSUMER', isActive: true, assignedRiderId: { not: null } },
  });

  for (const customer of customers) {
    if (!customer.assignedRiderId) continue;
    const existingStop = await db.deliveryStop.findUnique({
      where: { deliveryDate_customerId: { deliveryDate: dateStr, customerId: customer.id } },
    });

    // Do not overwrite already-completed stops
    if (existingStop && existingStop.status !== 'PENDING') {
      continue;
    }

    const { items, totalPaise } = await computeCustomerItemsForDate(customer.id, dateStr, db);

    if (items.length === 0) {
      if (existingStop) {
        await db.deliveryStop.delete({ where: { id: existingStop.id } });
      }
      continue;
    }

    await db.deliveryStop.upsert({
      where: { deliveryDate_customerId: { deliveryDate: dateStr, customerId: customer.id } },
      create: {
        deliveryDate: dateStr,
        customerId: customer.id,
        riderId: customer.assignedRiderId,
        routeOrder: customer.routeOrder,
        itemsJson: JSON.stringify(items),
        totalPaise,
        instructions: customer.deliveryInstructions,
        status: 'PENDING',
      },
      update: {
        riderId: customer.assignedRiderId,
        routeOrder: customer.routeOrder,
        itemsJson: JSON.stringify(items),
        totalPaise,
        instructions: customer.deliveryInstructions,
      },
    });
  }
}

/**
 * Enforces the morning rider lockout (default 07:00 IST).
 * Any PENDING stops for `dateStr` become NOT_DELIVERED with reason "missed delivery window"
 * and ₹0 charged to the customer.
 */
export async function enforceRiderLockoutSweep(
  dateStr?: string,
  now: Date = new Date(),
  db: PrismaClient = defaultPrisma
) {
  const targetDate = dateStr || getISTDateString(now);
  const settings = await getAppSettings(db);

  if (!isAfterLockoutIST(settings.riderLockoutTime, now)) {
    return { lockedOut: false, updatedCount: 0, lockoutTime: settings.riderLockoutTime };
  }

  const result = await db.deliveryStop.updateMany({
    where: {
      deliveryDate: targetDate,
      status: 'PENDING',
    },
    data: {
      status: 'NOT_DELIVERED',
      reason: 'missed delivery window',
    },
  });

  return {
    lockedOut: true,
    updatedCount: result.count,
    lockoutTime: settings.riderLockoutTime,
  };
}

export interface StopActionInput {
  stopId: string;
  riderId: string;
  status: 'DELIVERED' | 'NOT_DELIVERED';
  reason?: string;
  proofLat?: number;
  proofLng?: number;
  proofPhotoUrl?: string;
  clientActionAt?: string;
  idempotencyKey: string;
}

const OFFLINE_SYNC_GRACE_MINUTES = 30;

/**
 * Evaluates whether a rider stop action is allowed under the 7:00 AM IST lockout rule.
 * - Live actions at/after lockout are rejected.
 * - Offline actions taken before lockout (with valid clientActionAt + proof) are accepted
 *   within a bounded 30-minute grace window after lockout; otherwise rejected.
 */
export function evaluateLockoutForAction(params: {
  lockoutHHMM: string;
  now: Date;
  clientActionAt?: Date;
  hasProof: boolean;
}): { allowed: boolean; error?: string } {
  const lockoutMinutes = parseHHMMToMinutes(params.lockoutHHMM);
  const nowMinutes = getISTMinutesOfDay(params.now);

  if (nowMinutes < lockoutMinutes) {
    return { allowed: true };
  }

  // After lockout: only allow genuine offline actions captured before lockout and synced within grace window
  if (params.clientActionAt && params.hasProof) {
    const clientMinutes = getISTMinutesOfDay(params.clientActionAt);
    const withinGrace = nowMinutes <= lockoutMinutes + OFFLINE_SYNC_GRACE_MINUTES;
    if (clientMinutes < lockoutMinutes && withinGrace) {
      return { allowed: true };
    }
  }

  return {
    allowed: false,
    error: `Delivery lockout active after ${params.lockoutHHMM} IST. No deliveries can be marked.`,
  };
}

/**
 * Processes a rider delivery/non-delivery action idempotently.
 * Safe against duplicate taps and offline sync retries: never charges the customer twice.
 */
export async function processStopAction(
  input: StopActionInput,
  now: Date = new Date(),
  db: PrismaClient = defaultPrisma
) {
  // Check idempotency first
  const existingByKey = await db.deliveryStop.findUnique({
    where: { idempotencyKey: input.idempotencyKey },
  });
  if (existingByKey) {
    return { stop: existingByKey, duplicate: true };
  }

  const stop = await db.deliveryStop.findUnique({
    where: { id: input.stopId },
  });
  if (!stop) {
    throw new Error('STOP_NOT_FOUND');
  }
  if (stop.riderId !== input.riderId) {
    throw new Error('FORBIDDEN_STOP');
  }

  // If stop was already finalized by another request, return idempotently
  if (stop.status === 'DELIVERED') {
    return { stop, duplicate: true };
  }

  const settings = await getAppSettings(db);
  const clientDate = input.clientActionAt ? new Date(input.clientActionAt) : undefined;
  const hasProof = Boolean(
    (input.proofLat !== undefined && input.proofLng !== undefined) || input.proofPhotoUrl
  );

  if (input.status === 'DELIVERED') {
    const check = evaluateLockoutForAction({
      lockoutHHMM: settings.riderLockoutTime,
      now,
      clientActionAt: clientDate,
      hasProof,
    });
    if (!check.allowed) {
      throw new Error(`LOCKOUT_ACTIVE:${check.error}`);
    }
  }

  if (input.status === 'NOT_DELIVERED' && !input.reason) {
    throw new Error('REASON_REQUIRED');
  }

  const updatedStop = await db.deliveryStop.update({
    where: { id: stop.id },
    data: {
      status: input.status,
      reason: input.status === 'NOT_DELIVERED' ? input.reason : null,
      proofLat: input.proofLat,
      proofLng: input.proofLng,
      proofPhotoUrl: input.proofPhotoUrl,
      clientActionAt: clientDate,
      deliveredAt: input.status === 'DELIVERED' ? now : null,
      idempotencyKey: input.idempotencyKey,
    },
  });

  if (input.status === 'DELIVERED' && stop.totalPaise > 0) {
    const parsedItems = JSON.parse(stop.itemsJson) as StopItem[];
    const totalDiscount = parsedItems.reduce((s, it) => s + (it.discountPaise || 0), 0);
    const offerItem = parsedItems.find((it) => it.offerId && (it.discountPaise || 0) > 0);

    await applyWalletTransaction(
      {
        userId: stop.customerId,
        type: 'DEBIT',
        direction: 'OUT',
        amountPaise: stop.totalPaise,
        description:
          totalDiscount > 0
            ? `Milk delivery on ${stop.deliveryDate} (Saved ₹${(totalDiscount / 100).toFixed(0)} via offer)`
            : `Milk delivery on ${stop.deliveryDate}`,
        idempotencyKey: `delivery:${stop.deliveryDate}:${stop.customerId}`,
      },
      db
    );

    if (offerItem?.offerId && totalDiscount > 0) {
      const refId = `delivery:${stop.deliveryDate}:${stop.customerId}`;
      const existingUsage = await db.offerUsage.findFirst({
        where: { offerId: offerItem.offerId, userId: stop.customerId, referenceId: refId },
      });
      if (!existingUsage) {
        await db.offerUsage.create({
          data: {
            offerId: offerItem.offerId,
            userId: stop.customerId,
            discountPaise: totalDiscount,
            referenceId: refId,
          },
        });
      }
    }

    await recordDeliverySuccessForStreak(stop.customerId, stop.deliveryDate, db);
  } else if (input.status === 'NOT_DELIVERED') {
    await resetStreakOnFailure(stop.customerId, db);
  }

  return { stop: updatedStop, duplicate: false };
}
