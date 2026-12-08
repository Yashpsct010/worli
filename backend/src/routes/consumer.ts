import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../prisma';
import { AuthenticatedRequest, requireAuth, requireRole } from '../middleware/auth';
import { getAppSettings } from '../services/settingsService';
import {
  addDaysIST,
  doesSubscriptionDeliverOnDate,
  getEarliestEditableDateIST,
  getISTDateString,
  isAfterCutoffIST,
  isDeliveryDateLocked,
} from '../utils/ist';
import { syncStopsForDate } from '../services/routeService';
import { applyWalletTransaction, getLowBalanceStatus } from '../services/walletService';
import { evaluateEligibleOffer } from '../services/offerService';
import {
  createRazorpayOrder,
  generateRazorpaySignature,
  verifyRazorpaySignature,
} from '../services/razorpayService';

const router = Router();

router.use(requireAuth, requireRole('CONSUMER'));

router.get('/products', async (_req, res) => {
  const products = await prisma.product.findMany({
    where: { isActive: true },
    orderBy: { name: 'asc' },
  });
  res.json({ products });
});

router.get('/subscriptions', async (req: AuthenticatedRequest, res) => {
  const userId = req.user!.userId;
  const today = getISTDateString();
  const settings = await getAppSettings();

  const subscriptions = await prisma.subscription.findMany({
    where: { userId, status: { not: 'CANCELLED' } },
    include: {
      product: true,
      overrides: {
        where: { date: { gte: today } },
        orderBy: { date: 'asc' },
      },
    },
    orderBy: { createdAt: 'desc' },
  });

  res.json({
    subscriptions,
    istMeta: {
      todayIST: today,
      tomorrowIST: addDaysIST(today, 1),
      orderCutoffTime: settings.orderCutoffTime,
      isAfterCutoff: isAfterCutoffIST(settings.orderCutoffTime),
      earliestEditableDate: getEarliestEditableDateIST(settings.orderCutoffTime),
    },
  });
});

const createSubSchema = z.object({
  productId: z.string().min(1),
  quantity: z.number().int().min(1).max(20),
  frequency: z.enum(['DAILY', 'ALTERNATE_DAYS', 'WEEKDAYS']),
  weekdays: z.array(z.number().int().min(0).max(6)).optional(),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

router.post('/subscriptions', async (req: AuthenticatedRequest, res) => {
  const parsed = createSubSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid subscription data', details: parsed.error.flatten() });
    return;
  }

  const userId = req.user!.userId;
  const settings = await getAppSettings();
  const earliest = getEarliestEditableDateIST(settings.orderCutoffTime);
  const effectiveStart = parsed.data.startDate < earliest ? earliest : parsed.data.startDate;
  const cutoffApplied = parsed.data.startDate < earliest;

  const product = await prisma.product.findUnique({ where: { id: parsed.data.productId } });
  if (!product || !product.isActive) {
    res.status(404).json({ error: 'Product not found or inactive' });
    return;
  }

  const sub = await prisma.subscription.create({
    data: {
      userId,
      productId: product.id,
      quantity: parsed.data.quantity,
      frequency: parsed.data.frequency,
      weekdays: JSON.stringify(parsed.data.weekdays ?? []),
      startDate: effectiveStart,
      status: 'ACTIVE',
    },
    include: { product: true },
  });

  await syncStopsForDate(effectiveStart);

  res.status(201).json({
    subscription: sub,
    cutoffApplied,
    effectiveStartDate: effectiveStart,
    message: cutoffApplied
      ? `Nightly cutoff (${settings.orderCutoffTime} IST) has passed. Subscription starts on ${effectiveStart}.`
      : `Subscription created starting ${effectiveStart}.`,
  });
});

const updateSubSchema = z.object({
  quantity: z.number().int().min(1).max(20).optional(),
  status: z.enum(['ACTIVE', 'PAUSED', 'CANCELLED']).optional(),
});

router.patch('/subscriptions/:id', async (req: AuthenticatedRequest, res) => {
  const parsed = updateSubSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid update payload' });
    return;
  }

  const userId = req.user!.userId;
  const sub = await prisma.subscription.findUnique({ where: { id: String(req.params.id) } });
  if (!sub || sub.userId !== userId) {
    res.status(404).json({ error: 'Subscription not found' });
    return;
  }

  const settings = await getAppSettings();
  const today = getISTDateString();
  const tomorrow = addDaysIST(today, 1);
  const afterCutoff = isAfterCutoffIST(settings.orderCutoffTime);
  const effectiveDate = getEarliestEditableDateIST(settings.orderCutoffTime);

  // If quantity changed after 8 PM cutoff, keep tomorrow's quantity intact via an override
  if (parsed.data.quantity !== undefined && afterCutoff) {
    await prisma.subscriptionOverride.upsert({
      where: { subscriptionId_date: { subscriptionId: sub.id, date: tomorrow } },
      create: {
        subscriptionId: sub.id,
        date: tomorrow,
        type: 'QTY_CHANGE',
        quantity: sub.quantity,
      },
      update: {},
    });
  }

  const updated = await prisma.subscription.update({
    where: { id: sub.id },
    data: {
      quantity: parsed.data.quantity ?? sub.quantity,
      status: parsed.data.status ?? sub.status,
    },
    include: { product: true, overrides: true },
  });

  await syncStopsForDate(effectiveDate);

  res.json({
    subscription: updated,
    cutoffApplied: afterCutoff,
    effectiveDate,
    message: afterCutoff
      ? `Changes made after ${settings.orderCutoffTime} IST apply from ${effectiveDate} (day after tomorrow).`
      : `Changes applied from ${effectiveDate} (tomorrow).`,
  });
});

router.post('/subscriptions/:id/skip', async (req: AuthenticatedRequest, res) => {
  const userId = req.user!.userId;
  const sub = await prisma.subscription.findUnique({ where: { id: String(req.params.id) } });
  if (!sub || sub.userId !== userId) {
    res.status(404).json({ error: 'Subscription not found' });
    return;
  }

  const settings = await getAppSettings();
  const today = getISTDateString();
  const tomorrow = addDaysIST(today, 1);
  const requestedDate = typeof req.body?.date === 'string' ? req.body.date : tomorrow;
  const afterCutoff = isAfterCutoffIST(settings.orderCutoffTime);
  const earliest = getEarliestEditableDateIST(settings.orderCutoffTime);

  const effectiveDate = requestedDate < earliest ? earliest : requestedDate;
  const cutoffApplied = requestedDate < earliest;

  const override = await prisma.subscriptionOverride.upsert({
    where: { subscriptionId_date: { subscriptionId: sub.id, date: effectiveDate } },
    create: {
      subscriptionId: sub.id,
      date: effectiveDate,
      type: 'SKIP',
    },
    update: {
      type: 'SKIP',
      quantity: null,
    },
  });

  await syncStopsForDate(effectiveDate);

  res.json({
    override,
    cutoffApplied,
    afterCutoff,
    effectiveDate,
    message: cutoffApplied
      ? `Cutoff (${settings.orderCutoffTime} IST) passed. Tomorrow is locked, so ${effectiveDate} (day after tomorrow) was skipped instead.`
      : `Delivery skipped for ${effectiveDate}.`,
  });
});

const pauseSchema = z.object({
  pausedFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  pausedTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

router.post('/subscriptions/:id/pause', async (req: AuthenticatedRequest, res) => {
  const parsed = pauseSchema.safeParse(req.body);
  if (!parsed.success || parsed.data.pausedTo < parsed.data.pausedFrom) {
    res.status(400).json({ error: 'Invalid vacation date range' });
    return;
  }

  const userId = req.user!.userId;
  const sub = await prisma.subscription.findUnique({ where: { id: String(req.params.id) } });
  if (!sub || sub.userId !== userId) {
    res.status(404).json({ error: 'Subscription not found' });
    return;
  }

  const settings = await getAppSettings();
  const earliest = getEarliestEditableDateIST(settings.orderCutoffTime);
  const effectiveFrom = parsed.data.pausedFrom < earliest ? earliest : parsed.data.pausedFrom;
  const cutoffApplied = parsed.data.pausedFrom < earliest;

  if (parsed.data.pausedTo < effectiveFrom) {
    res.status(400).json({
      error: `All selected dates are locked past the ${settings.orderCutoffTime} IST cutoff. Earliest editable date is ${earliest}.`,
    });
    return;
  }

  const updated = await prisma.subscription.update({
    where: { id: sub.id },
    data: {
      pausedFrom: effectiveFrom,
      pausedTo: parsed.data.pausedTo,
    },
    include: { product: true },
  });

  await syncStopsForDate(effectiveFrom);

  res.json({
    subscription: updated,
    cutoffApplied,
    effectiveFrom,
    message: cutoffApplied
      ? `Cutoff passed. Vacation pause starts from ${effectiveFrom} through ${parsed.data.pausedTo}.`
      : `Subscription paused from ${effectiveFrom} to ${parsed.data.pausedTo}.`,
  });
});

router.get('/addons', async (req: AuthenticatedRequest, res) => {
  const today = getISTDateString();
  const addons = await prisma.addonOrder.findMany({
    where: { userId: req.user!.userId, deliveryDate: { gte: today } },
    include: { product: true },
    orderBy: { deliveryDate: 'asc' },
  });
  res.json({ addons });
});

const addonSchema = z.object({
  productId: z.string().min(1),
  quantity: z.number().int().min(1).max(20),
  deliveryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

router.post('/addons', async (req: AuthenticatedRequest, res) => {
  const parsed = addonSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid add-on request' });
    return;
  }

  const settings = await getAppSettings();
  const earliest = getEarliestEditableDateIST(settings.orderCutoffTime);
  const requested = parsed.data.deliveryDate || earliest;
  const effectiveDate = requested < earliest ? earliest : requested;
  const cutoffApplied = isDeliveryDateLocked(requested, settings.orderCutoffTime);

  const product = await prisma.product.findUnique({ where: { id: parsed.data.productId } });
  if (!product || !product.isActive) {
    res.status(404).json({ error: 'Product not found or inactive' });
    return;
  }

  const addon = await prisma.addonOrder.create({
    data: {
      userId: req.user!.userId,
      productId: product.id,
      deliveryDate: effectiveDate,
      quantity: parsed.data.quantity,
      pricePaise: product.pricePaise,
      status: 'SCHEDULED',
    },
    include: { product: true },
  });

  await syncStopsForDate(effectiveDate);

  res.status(201).json({
    addon,
    cutoffApplied,
    effectiveDate,
    message: cutoffApplied
      ? `Cutoff (${settings.orderCutoffTime} IST) passed. Add-on scheduled for ${effectiveDate}.`
      : `One-time add-on scheduled for ${effectiveDate}.`,
  });
});

router.get('/calendar', async (req: AuthenticatedRequest, res) => {
  const userId = req.user!.userId;
  const today = getISTDateString();
  const fromDate = addDaysIST(today, -14);
  const toDate = addDaysIST(today, 7);

  const stops = await prisma.deliveryStop.findMany({
    where: {
      customerId: userId,
      deliveryDate: { gte: fromDate, lte: toDate },
    },
  });
  const stopMap = new Map(stops.map((s) => [s.deliveryDate, s]));

  const subs = await prisma.subscription.findMany({
    where: { userId, status: 'ACTIVE' },
    include: { overrides: { where: { date: { gte: fromDate, lte: toDate } } } },
  });

  const days: Array<{ date: string; status: string; reason?: string | null; totalPaise?: number }> = [];
  for (let offset = -14; offset <= 7; offset++) {
    const d = addDaysIST(today, offset);
    const stop = stopMap.get(d);
    if (stop) {
      days.push({
        date: d,
        status: stop.status, // DELIVERED | NOT_DELIVERED | PENDING
        reason: stop.reason,
        totalPaise: stop.totalPaise,
      });
      continue;
    }

    const isPaused = subs.some((s) => s.pausedFrom && s.pausedTo && d >= s.pausedFrom && d <= s.pausedTo);
    const isSkipped = subs.some((s) => s.overrides.some((o) => o.date === d && o.type === 'SKIP'));
    const isScheduled = subs.some((s) => doesSubscriptionDeliverOnDate(s, d));

    let status = 'NO_ORDER';
    if (isSkipped) status = 'SKIPPED';
    else if (isPaused) status = 'PAUSED';
    else if (isScheduled && d >= today) status = 'SCHEDULED';

    days.push({ date: d, status });
  }

  res.json({ todayIST: today, days });
});

router.get('/wallet', async (req: AuthenticatedRequest, res) => {
  const userId = req.user!.userId;
  const lowBalance = await getLowBalanceStatus(userId);
  const transactions = await prisma.walletTransaction.findMany({
    where: { userId },
    orderBy: { createdAt: 'desc' },
    take: 50,
  });

  const today = getISTDateString();
  const activeOffers = await prisma.offer.findMany({
    where: {
      isActive: true,
      startDate: { lte: today },
      endDate: { gte: today },
    },
    orderBy: { valuePaise: 'desc' },
  });

  res.json({
    ...lowBalance,
    transactions,
    activeOffers,
  });
});

const rechargeOrderSchema = z.object({
  amountPaise: z.number().int().min(10000).max(5000000), // ₹100 to ₹50,000
  offerId: z.string().optional(),
});

router.post('/wallet/recharge/order', async (req: AuthenticatedRequest, res) => {
  const parsed = rechargeOrderSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Recharge amount must be between ₹100 and ₹50,000' });
    return;
  }

  const userId = req.user!.userId;
  const offerEval = await evaluateEligibleOffer({
    userId,
    offerId: parsed.data.offerId,
    amountPaise: parsed.data.amountPaise,
    context: 'RECHARGE',
  });

  const bonusPaise = offerEval ? offerEval.bonusOrDiscountPaise : 0;
  const rzpOrder = await createRazorpayOrder(
    parsed.data.amountPaise,
    `rcpt_${userId.slice(-6)}_${Date.now()}`
  );

  await prisma.razorpayOrder.create({
    data: {
      userId,
      razorpayOrderId: rzpOrder.razorpayOrderId,
      amountPaise: parsed.data.amountPaise,
      offerId: offerEval?.offer.id ?? null,
      bonusPaise,
      status: 'CREATED',
    },
  });

  res.json({
    ...rzpOrder,
    appliedOffer: offerEval
      ? {
          id: offerEval.offer.id,
          title: offerEval.offer.title,
          bonusPaise,
        }
      : null,
    totalCreditPaise: parsed.data.amountPaise + bonusPaise,
  });
});

const verifyRechargeSchema = z.object({
  razorpayOrderId: z.string().min(1),
  razorpayPaymentId: z.string().min(1),
  razorpaySignature: z.string().optional(),
  simulateTestPayment: z.boolean().optional(),
});

router.post('/wallet/recharge/verify', async (req: AuthenticatedRequest, res) => {
  const parsed = verifyRechargeSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid payment verification payload' });
    return;
  }

  const userId = req.user!.userId;
  const rzpOrder = await prisma.razorpayOrder.findUnique({
    where: { razorpayOrderId: parsed.data.razorpayOrderId },
  });

  if (!rzpOrder || rzpOrder.userId !== userId) {
    res.status(404).json({ error: 'Order not found' });
    return;
  }

  // In mock test mode, server computes the HMAC signature for simulated test checkout
  const signature =
    parsed.data.simulateTestPayment && (process.env.RAZORPAY_MODE || 'mock') === 'mock'
      ? generateRazorpaySignature(parsed.data.razorpayOrderId, parsed.data.razorpayPaymentId)
      : parsed.data.razorpaySignature || '';

  if (!verifyRazorpaySignature(parsed.data.razorpayOrderId, parsed.data.razorpayPaymentId, signature)) {
    res.status(400).json({ error: 'Invalid Razorpay payment signature' });
    return;
  }

  const creditResult = await applyWalletTransaction({
    userId,
    type: 'CREDIT',
    direction: 'IN',
    amountPaise: rzpOrder.amountPaise,
    description: 'Wallet recharge via Razorpay Test Mode',
    idempotencyKey: `rzp_credit:${rzpOrder.razorpayOrderId}`,
    razorpayOrderId: rzpOrder.razorpayOrderId,
    razorpayPaymentId: parsed.data.razorpayPaymentId,
  });

  let finalBalance = creditResult.balancePaise;

  if (!creditResult.duplicate && rzpOrder.bonusPaise > 0 && rzpOrder.offerId) {
    const bonusResult = await applyWalletTransaction({
      userId,
      type: 'OFFER_BONUS',
      direction: 'IN',
      amountPaise: rzpOrder.bonusPaise,
      description: 'Offer bonus credit on recharge',
      idempotencyKey: `rzp_bonus:${rzpOrder.razorpayOrderId}`,
      razorpayOrderId: rzpOrder.razorpayOrderId,
      razorpayPaymentId: parsed.data.razorpayPaymentId,
    });
    finalBalance = bonusResult.balancePaise;

    await prisma.offerUsage.create({
      data: {
        offerId: rzpOrder.offerId,
        userId,
        discountPaise: rzpOrder.bonusPaise,
        referenceId: rzpOrder.razorpayOrderId,
      },
    });
  }

  if (rzpOrder.status !== 'PAID') {
    await prisma.razorpayOrder.update({
      where: { id: rzpOrder.id },
      data: { status: 'PAID' },
    });
  }

  res.json({
    ok: true,
    duplicate: creditResult.duplicate,
    balancePaise: finalBalance,
    creditedPaise: rzpOrder.amountPaise,
    bonusPaise: rzpOrder.bonusPaise,
  });
});

const instructionsSchema = z.object({
  deliveryInstructions: z.string().min(2).max(200),
  address: z.string().min(4).max(300).optional(),
});

router.patch('/profile/instructions', async (req: AuthenticatedRequest, res) => {
  const parsed = instructionsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid delivery instructions' });
    return;
  }

  const updated = await prisma.user.update({
    where: { id: req.user!.userId },
    data: {
      deliveryInstructions: parsed.data.deliveryInstructions,
      ...(parsed.data.address ? { address: parsed.data.address } : {}),
    },
  });

  const settings = await getAppSettings();
  await syncStopsForDate(getEarliestEditableDateIST(settings.orderCutoffTime));

  res.json({
    deliveryInstructions: updated.deliveryInstructions,
    address: updated.address,
  });
});

router.get('/complaints', async (req: AuthenticatedRequest, res) => {
  const complaints = await prisma.complaint.findMany({
    where: { userId: req.user!.userId },
    orderBy: { createdAt: 'desc' },
  });
  res.json({ complaints });
});

const complaintSchema = z.object({
  deliveryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  category: z.enum(['SPOILT', 'LEAKED', 'MISSED_DELIVERY', 'OTHER']),
  description: z.string().min(5).max(500),
  photoUrl: z.string().optional(),
});

router.post('/complaints', async (req: AuthenticatedRequest, res) => {
  const parsed = complaintSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid complaint details' });
    return;
  }

  const complaint = await prisma.complaint.create({
    data: {
      userId: req.user!.userId,
      ...parsed.data,
    },
  });
  res.status(201).json({ complaint });
});

export default router;
