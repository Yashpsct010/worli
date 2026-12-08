import { Offer, PrismaClient } from '@prisma/client';
import { prisma as defaultPrisma } from '../prisma';
import { getISTDateString } from '../utils/ist';

export interface OfferEvaluationResult {
  offer: Offer;
  bonusOrDiscountPaise: number;
}

/**
 * Evaluates a single offer's eligibility and discount/bonus amount on the server.
 * Never trusts client-supplied offer amounts.
 */
export function computeOfferBenefitPaise(offer: Offer, baseAmountPaise: number): number {
  if (offer.type === 'RECHARGE_BONUS') {
    if (baseAmountPaise < offer.minRechargePaise) return 0;
    return offer.valuePaise;
  }
  if (offer.type === 'PERCENT_DISCOUNT') {
    if (baseAmountPaise < offer.minRechargePaise) return 0;
    return Math.round((baseAmountPaise * offer.valuePaise) / 100);
  }
  if (offer.type === 'NEW_SUBSCRIBER_FLAT_PRICE') {
    // Flat ₹1 (100 paise) or fixed price per unit -> discount is baseAmount - valuePaise
    return Math.max(0, baseAmountPaise - offer.valuePaise);
  }
  return 0;
}

/**
 * Finds the best eligible offer for a user and recharge/order amount.
 */
export async function evaluateEligibleOffer(
  params: {
    userId: string;
    offerId?: string;
    amountPaise: number;
    context: 'RECHARGE' | 'SUBSCRIPTION';
    todayIST?: string;
  },
  db: PrismaClient = defaultPrisma
): Promise<OfferEvaluationResult | null> {
  const today = params.todayIST || getISTDateString();

  const whereClause: Record<string, unknown> = {
    isActive: true,
    startDate: { lte: today },
    endDate: { gte: today },
  };
  if (params.offerId) {
    whereClause.id = params.offerId;
  }

  const offers = await db.offer.findMany({
    where: whereClause,
    orderBy: { valuePaise: 'desc' },
  });

  if (offers.length === 0) return null;

  const priorDeliveriesCount = await db.deliveryStop.count({
    where: { customerId: params.userId, status: 'DELIVERED' },
  });
  const isNewSubscriber = priorDeliveriesCount === 0;

  let best: OfferEvaluationResult | null = null;

  for (const offer of offers) {
    if (params.context === 'RECHARGE' && offer.type === 'NEW_SUBSCRIBER_FLAT_PRICE') {
      continue;
    }
    if (offer.eligibility === 'NEW_SUBSCRIBER' && !isNewSubscriber) {
      continue;
    }

    const usedCount = await db.offerUsage.count({
      where: { offerId: offer.id, userId: params.userId },
    });
    if (usedCount >= offer.maxUsesPerUser) {
      continue;
    }

    const benefit = computeOfferBenefitPaise(offer, params.amountPaise);
    if (benefit > 0 && (!best || benefit > best.bonusOrDiscountPaise)) {
      best = { offer, bonusOrDiscountPaise: benefit };
    }
  }

  return best;
}
