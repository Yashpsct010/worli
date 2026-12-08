import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../prisma';
import { requireAuth, requireRole } from '../middleware/auth';
import { addDaysIST, getISTDateString, isAfterCutoffIST } from '../utils/ist';
import { getAppSettings } from '../services/settingsService';
import { applyWalletTransaction } from '../services/walletService';
import { computeCustomerItemsForDate, enforceRiderLockoutSweep, syncStopsForDate } from '../services/routeService';

const router = Router();

router.use(requireAuth, requireRole('ADMIN'));

router.get('/dashboard', async (_req, res) => {
  const today = getISTDateString();
  await syncStopsForDate(today);
  await enforceRiderLockoutSweep(today);

  const stops = await prisma.deliveryStop.findMany({ where: { deliveryDate: today } });
  const delivered = stops.filter((s) => s.status === 'DELIVERED');
  const notDelivered = stops.filter((s) => s.status === 'NOT_DELIVERED');
  const pending = stops.filter((s) => s.status === 'PENDING');

  const todayRevenuePaise = delivered.reduce((sum, s) => sum + s.totalPaise, 0);
  const notDeliveredRate = stops.length > 0 ? Number(((notDelivered.length / stops.length) * 100).toFixed(1)) : 0;
  const activeSubscriptions = await prisma.subscription.count({ where: { status: 'ACTIVE' } });
  const openComplaints = await prisma.complaint.count({ where: { status: 'OPEN' } });

  res.json({
    todayIST: today,
    totalStops: stops.length,
    deliveredCount: delivered.length,
    pendingCount: pending.length,
    notDeliveredCount: notDelivered.length,
    notDeliveredRate,
    todayRevenuePaise,
    activeSubscriptions,
    openComplaints,
  });
});

// Products CRUD
router.get('/products', async (_req, res) => {
  const products = await prisma.product.findMany({ orderBy: { name: 'asc' } });
  res.json({ products });
});

const productSchema = z.object({
  name: z.string().min(2),
  unit: z.string().min(1),
  pricePaise: z.number().int().min(100),
  category: z.string().optional(),
  description: z.string().optional(),
  isActive: z.boolean().optional(),
});

router.post('/products', async (req, res) => {
  const parsed = productSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid product data' });
    return;
  }
  const product = await prisma.product.create({ data: parsed.data });
  res.status(201).json({ product });
});

router.patch('/products/:id', async (req, res) => {
  const parsed = productSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid product update' });
    return;
  }
  const product = await prisma.product.update({
    where: { id: req.params.id },
    data: parsed.data,
  });
  res.json({ product });
});

// Customers & Manual Wallet Adjustment
router.get('/customers', async (_req, res) => {
  const customers = await prisma.user.findMany({
    where: { role: 'CONSUMER' },
    include: {
      subscriptions: {
        where: { status: { not: 'CANCELLED' } },
        include: { product: true },
      },
      assignedRider: { select: { id: true, name: true, phone: true } },
      streak: true,
    },
    orderBy: { name: 'asc' },
  });
  res.json({ customers });
});

const manualWalletSchema = z.object({
  direction: z.enum(['IN', 'OUT']),
  amountPaise: z.number().int().min(100),
  reason: z.string().min(3).max(200),
});

router.post('/customers/:id/wallet', async (req, res) => {
  const parsed = manualWalletSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Amount and reason (min 3 chars) are required' });
    return;
  }

  const result = await applyWalletTransaction({
    userId: req.params.id,
    type: parsed.data.direction === 'IN' ? 'MANUAL_CREDIT' : 'MANUAL_DEBIT',
    direction: parsed.data.direction,
    amountPaise: parsed.data.amountPaise,
    description: `Admin adjustment: ${parsed.data.reason}`,
    reason: parsed.data.reason,
    idempotencyKey: `admin_manual:${req.params.id}:${Date.now()}:${Math.random()}`,
  });

  res.json(result);
});

// Tomorrow's Demand Sheet (locked after 8 PM IST cutoff)
router.get('/demand/tomorrow', async (req, res) => {
  const today = getISTDateString();
  const tomorrow = addDaysIST(today, 1);
  const settings = await getAppSettings();
  const isLocked = isAfterCutoffIST(settings.orderCutoffTime);

  const customers = await prisma.user.findMany({
    where: { role: 'CONSUMER', isActive: true },
  });

  const demandMap = new Map<
    string,
    { productId: string; name: string; unit: string; totalQuantity: number; totalPaise: number }
  >();

  for (const c of customers) {
    const { items } = await computeCustomerItemsForDate(c.id, tomorrow);
    for (const item of items) {
      const prev = demandMap.get(item.productId);
      if (prev) {
        prev.totalQuantity += item.quantity;
        prev.totalPaise += item.quantity * item.pricePaise;
      } else {
        demandMap.set(item.productId, {
          productId: item.productId,
          name: item.name,
          unit: item.unit,
          totalQuantity: item.quantity,
          totalPaise: item.quantity * item.pricePaise,
        });
      }
    }
  }

  const demand = Array.from(demandMap.values()).sort((a, b) => a.name.localeCompare(b.name));

  if (req.query.format === 'csv') {
    const header = 'Product,Unit,Total Quantity,Total Value (INR)\n';
    const rows = demand
      .map((d) => `"${d.name}","${d.unit}",${d.totalQuantity},${(d.totalPaise / 100).toFixed(2)}`)
      .join('\n');
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', `attachment; filename="demand-${tomorrow}.csv"`);
    res.send(header + rows);
    return;
  }

  res.json({
    dateIST: tomorrow,
    cutoffTime: settings.orderCutoffTime,
    isLocked,
    demand,
  });
});

// Riders & Route Assignment
router.get('/riders', async (_req, res) => {
  const riders = await prisma.user.findMany({
    where: { role: 'RIDER' },
    include: {
      customers: {
        select: { id: true, name: true, phone: true, address: true, routeOrder: true },
        orderBy: { routeOrder: 'asc' },
      },
    },
    orderBy: { name: 'asc' },
  });
  res.json({ riders });
});

const createRiderSchema = z.object({
  name: z.string().min(2),
  phone: z.string().min(8).max(15),
});

router.post('/riders', async (req, res) => {
  const parsed = createRiderSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid rider details' });
    return;
  }
  const rider = await prisma.user.create({
    data: {
      role: 'RIDER',
      name: parsed.data.name,
      phone: parsed.data.phone,
    },
  });
  res.status(201).json({ rider });
});

const assignRouteSchema = z.object({
  assignments: z.array(
    z.object({
      customerId: z.string().min(1),
      routeOrder: z.number().int().min(0),
    })
  ),
});

router.post('/riders/:id/assign', async (req, res) => {
  const parsed = assignRouteSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid route assignment payload' });
    return;
  }

  for (const item of parsed.data.assignments) {
    await prisma.user.update({
      where: { id: item.customerId },
      data: {
        assignedRiderId: req.params.id,
        routeOrder: item.routeOrder,
      },
    });
  }

  await syncStopsForDate(getISTDateString());
  await syncStopsForDate(addDaysIST(getISTDateString(), 1));

  res.json({ ok: true, assignedCount: parsed.data.assignments.length });
});

// Today's Delivery Status per Route
router.get('/routes/today', async (_req, res) => {
  const today = getISTDateString();
  await syncStopsForDate(today);
  await enforceRiderLockoutSweep(today);

  const riders = await prisma.user.findMany({
    where: { role: 'RIDER', isActive: true },
    orderBy: { name: 'asc' },
  });

  const stops = await prisma.deliveryStop.findMany({
    where: { deliveryDate: today },
    include: {
      customer: { select: { id: true, name: true, phone: true, address: true } },
    },
    orderBy: { routeOrder: 'asc' },
  });

  const routes = riders.map((rider) => {
    const riderStops = stops.filter((s) => s.riderId === rider.id);
    return {
      rider: { id: rider.id, name: rider.name, phone: rider.phone },
      deliveredCount: riderStops.filter((s) => s.status === 'DELIVERED').length,
      pendingCount: riderStops.filter((s) => s.status === 'PENDING').length,
      notDeliveredCount: riderStops.filter((s) => s.status === 'NOT_DELIVERED').length,
      totalCount: riderStops.length,
      stops: riderStops,
    };
  });

  res.json({ todayIST: today, routes });
});

// Settings (Cutoff & Lockout)
router.get('/settings', async (_req, res) => {
  const settings = await getAppSettings();
  res.json({ settings });
});

const settingsSchema = z.object({
  orderCutoffTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  riderLockoutTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
});

router.patch('/settings', async (req, res) => {
  const parsed = settingsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Times must be in HH:MM 24-hour IST format' });
    return;
  }

  const current = await getAppSettings();
  const settings = await prisma.appSettings.update({
    where: { id: current.id },
    data: parsed.data,
  });
  res.json({ settings });
});

// Offers CRUD & Analytics
router.get('/offers', async (_req, res) => {
  const offers = await prisma.offer.findMany({
    include: { usages: true },
    orderBy: { createdAt: 'desc' },
  });

  const enriched = offers.map((offer) => {
    const uniqueCustomers = new Set(offer.usages.map((u) => u.userId)).size;
    const totalDiscountPaise = offer.usages.reduce((sum, u) => sum + u.discountPaise, 0);
    return {
      ...offer,
      usagesCount: offer.usages.length,
      uniqueCustomersCount: uniqueCustomers,
      totalDiscountPaise,
    };
  });

  res.json({ offers: enriched });
});

const offerSchema = z.object({
  title: z.string().min(2),
  description: z.string().min(2),
  type: z.enum(['RECHARGE_BONUS', 'NEW_SUBSCRIBER_FLAT_PRICE', 'PERCENT_DISCOUNT']),
  valuePaise: z.number().int().min(1),
  minRechargePaise: z.number().int().min(0).default(0),
  eligibility: z.enum(['ALL', 'NEW_SUBSCRIBER']).default('ALL'),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  maxUsesPerUser: z.number().int().min(1).default(1),
  isActive: z.boolean().default(true),
});

router.post('/offers', async (req, res) => {
  const parsed = offerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid offer payload' });
    return;
  }
  const offer = await prisma.offer.create({ data: parsed.data });
  res.status(201).json({ offer });
});

router.patch('/offers/:id', async (req, res) => {
  const parsed = offerSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid offer update' });
    return;
  }
  const offer = await prisma.offer.update({
    where: { id: req.params.id },
    data: parsed.data,
  });
  res.json({ offer });
});

// Complaints Queue
router.get('/complaints', async (_req, res) => {
  const complaints = await prisma.complaint.findMany({
    include: { user: { select: { id: true, name: true, phone: true } } },
    orderBy: { createdAt: 'desc' },
  });
  res.json({ complaints });
});

const resolveComplaintSchema = z.object({
  refundPaise: z.number().int().min(0).default(0),
  adminNote: z.string().optional(),
});

router.post('/complaints/:id/resolve', async (req, res) => {
  const parsed = resolveComplaintSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid resolution payload' });
    return;
  }

  const complaint = await prisma.complaint.findUnique({ where: { id: req.params.id } });
  if (!complaint) {
    res.status(404).json({ error: 'Complaint not found' });
    return;
  }

  if (parsed.data.refundPaise > 0 && complaint.status !== 'RESOLVED') {
    await applyWalletTransaction({
      userId: complaint.userId,
      type: 'REFUND',
      direction: 'IN',
      amountPaise: parsed.data.refundPaise,
      description: `Refund for ${complaint.category} on ${complaint.deliveryDate}`,
      idempotencyKey: `complaint_refund:${complaint.id}`,
    });
  }

  const updated = await prisma.complaint.update({
    where: { id: complaint.id },
    data: {
      status: 'RESOLVED',
      refundPaise: parsed.data.refundPaise,
      adminNote: parsed.data.adminNote,
    },
  });

  res.json({ complaint: updated });
});

export default router;
