import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../prisma';
import { AuthenticatedRequest, requireAuth, signToken } from '../middleware/auth';
import { getLowBalanceStatus } from '../services/walletService';
import { getAppSettings } from '../services/settingsService';
import { getEarliestEditableDateIST, getISTDateString, isAfterCutoffIST } from '../utils/ist';

const router = Router();
const MOCK_OTP = process.env.MOCK_OTP || '123456';

const sendOtpSchema = z.object({
  phone: z.string().min(8).max(15),
});

const verifyOtpSchema = z.object({
  phone: z.string().min(8).max(15),
  otp: z.string().min(4).max(8),
  name: z.string().optional(),
});

router.post('/send-otp', async (req, res) => {
  const parsed = sendOtpSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid phone number' });
    return;
  }
  const phone = parsed.data.phone.trim();
  const existing = await prisma.user.findUnique({ where: { phone } });

  res.json({
    ok: true,
    phone,
    isNewUser: !existing,
    message: `OTP sent. Use mock OTP ${MOCK_OTP} to sign in.`,
  });
});

router.post('/verify-otp', async (req, res) => {
  const parsed = verifyOtpSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid phone or OTP format' });
    return;
  }

  const phone = parsed.data.phone.trim();
  const otp = parsed.data.otp.trim();

  if (otp !== MOCK_OTP) {
    res.status(401).json({ error: `Invalid OTP. Use ${MOCK_OTP} for test login.` });
    return;
  }

  let user = await prisma.user.findUnique({ where: { phone } });
  if (!user) {
    // Assign to first active rider by default so new consumers can subscribe immediately
    const defaultRider = await prisma.user.findFirst({
      where: { role: 'RIDER', isActive: true },
      orderBy: { createdAt: 'asc' },
    });

    user = await prisma.user.create({
      data: {
        phone,
        name: parsed.data.name?.trim() || `Customer ${phone.slice(-4)}`,
        role: 'CONSUMER',
        address: 'Indiranagar, Bengaluru',
        assignedRiderId: defaultRider?.id ?? null,
        routeOrder: 99,
      },
    });
  }

  const token = signToken({
    userId: user.id,
    role: user.role as 'CONSUMER' | 'RIDER' | 'ADMIN',
    phone: user.phone,
  });

  res.json({
    token,
    user: {
      id: user.id,
      role: user.role,
      phone: user.phone,
      name: user.name,
      address: user.address,
      deliveryInstructions: user.deliveryInstructions,
      walletBalancePaise: user.walletBalancePaise,
    },
  });
});

router.get('/me', requireAuth, async (req: AuthenticatedRequest, res) => {
  const user = await prisma.user.findUnique({
    where: { id: req.user!.userId },
    include: { streak: true },
  });
  if (!user) {
    res.status(404).json({ error: 'User not found' });
    return;
  }

  const settings = await getAppSettings();
  const lowBalance = user.role === 'CONSUMER' ? await getLowBalanceStatus(user.id) : null;

  res.json({
    user: {
      id: user.id,
      role: user.role,
      phone: user.phone,
      name: user.name,
      email: user.email,
      address: user.address,
      deliveryInstructions: user.deliveryInstructions,
      walletBalancePaise: user.walletBalancePaise,
      streak: user.streak,
    },
    lowBalance,
    istMeta: {
      todayIST: getISTDateString(),
      orderCutoffTime: settings.orderCutoffTime,
      riderLockoutTime: settings.riderLockoutTime,
      isAfterCutoff: isAfterCutoffIST(settings.orderCutoffTime),
      earliestEditableDate: getEarliestEditableDateIST(settings.orderCutoffTime),
    },
  });
});

export default router;
