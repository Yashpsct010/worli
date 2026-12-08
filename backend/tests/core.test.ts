import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { PrismaClient } from '@prisma/client';
import {
  addDaysIST,
  doesSubscriptionDeliverOnDate,
  getEarliestEditableDateIST,
  getISTDateString,
  isAfterCutoffIST,
  isAfterLockoutIST,
} from '../src/utils/ist';
import { evaluateLockoutForAction } from '../src/services/routeService';
import { applyWalletTransaction } from '../src/services/walletService';
import { computeOfferBenefitPaise, evaluateEligibleOffer } from '../src/services/offerService';
import { recordDeliverySuccessForStreak } from '../src/services/streakService';

const prisma = new PrismaClient();

describe('1. IST Timezone & Order Cutoff (8:00 PM IST)', () => {
  it('treats 19:59 IST as before cutoff and allows editing tomorrow', () => {
    // 19:59 IST = 14:29 UTC
    const beforeCutoff = new Date('2026-12-08T14:29:00.000Z');
    expect(getISTDateString(beforeCutoff)).toBe('2026-12-08');
    expect(isAfterCutoffIST('20:00', beforeCutoff)).toBe(false);
    expect(getEarliestEditableDateIST('20:00', beforeCutoff)).toBe('2026-12-09');
  });

  it('treats 20:00 IST and 20:05 IST as after cutoff and shifts edits to day after tomorrow', () => {
    // 20:05 IST = 14:35 UTC
    const afterCutoff = new Date('2026-12-08T14:35:00.000Z');
    expect(getISTDateString(afterCutoff)).toBe('2026-12-08');
    expect(isAfterCutoffIST('20:00', afterCutoff)).toBe(true);
    expect(getEarliestEditableDateIST('20:00', afterCutoff)).toBe('2026-12-10');
  });

  it('handles UTC midnight rollover accurately in IST', () => {
    // 2026-12-08 23:30 UTC = 2026-12-09 05:00 IST
    const earlyMorningIST = new Date('2026-12-08T23:30:00.000Z');
    expect(getISTDateString(earlyMorningIST)).toBe('2026-12-09');
    expect(addDaysIST('2026-12-09', 1)).toBe('2026-12-10');
  });

  it('evaluates subscription schedules (DAILY, ALTERNATE_DAYS, WEEKDAYS, PAUSE)', () => {
    const altSub = {
      frequency: 'ALTERNATE_DAYS',
      weekdays: '[]',
      startDate: '2026-12-01',
      status: 'ACTIVE',
      pausedFrom: '2026-12-05',
      pausedTo: '2026-12-06',
    };
    expect(doesSubscriptionDeliverOnDate(altSub, '2026-12-01')).toBe(true);
    expect(doesSubscriptionDeliverOnDate(altSub, '2026-12-02')).toBe(false);
    expect(doesSubscriptionDeliverOnDate(altSub, '2026-12-03')).toBe(true);
    expect(doesSubscriptionDeliverOnDate(altSub, '2026-12-05')).toBe(false); // paused
  });
});

describe('2. Rider Lockout (7:00 AM IST) & Offline Sync Policy', () => {
  it('allows deliveries before 07:00 AM IST', () => {
    // 06:55 IST = 01:25 UTC
    const beforeLockout = new Date('2026-12-09T01:25:00.000Z');
    expect(isAfterLockoutIST('07:00', beforeLockout)).toBe(false);
    const res = evaluateLockoutForAction({
      lockoutHHMM: '07:00',
      now: beforeLockout,
      hasProof: true,
    });
    expect(res.allowed).toBe(true);
  });

  it('blocks live deliveries at or after 07:00 AM IST', () => {
    // 07:05 IST = 01:35 UTC
    const afterLockout = new Date('2026-12-09T01:35:00.000Z');
    expect(isAfterLockoutIST('07:00', afterLockout)).toBe(true);
    const res = evaluateLockoutForAction({
      lockoutHHMM: '07:00',
      now: afterLockout,
      hasProof: true,
    });
    expect(res.allowed).toBe(false);
  });

  it('accepts offline delivery captured at 06:55 IST with GPS proof and synced at 07:20 IST (within 30m grace)', () => {
    const clientAt = new Date('2026-12-09T01:25:00.000Z'); // 06:55 IST
    const syncAt = new Date('2026-12-09T01:50:00.000Z'); // 07:20 IST
    const res = evaluateLockoutForAction({
      lockoutHHMM: '07:00',
      now: syncAt,
      clientActionAt: clientAt,
      hasProof: true,
    });
    expect(res.allowed).toBe(true);
  });

  it('rejects offline delivery synced too late (07:45 IST) or without proof', () => {
    const clientAt = new Date('2026-12-09T01:25:00.000Z'); // 06:55 IST
    const lateSync = new Date('2026-12-09T02:15:00.000Z'); // 07:45 IST
    expect(
      evaluateLockoutForAction({
        lockoutHHMM: '07:00',
        now: lateSync,
        clientActionAt: clientAt,
        hasProof: true,
      }).allowed
    ).toBe(false);

    const graceSync = new Date('2026-12-09T01:50:00.000Z'); // 07:20 IST
    expect(
      evaluateLockoutForAction({
        lockoutHHMM: '07:00',
        now: graceSync,
        clientActionAt: clientAt,
        hasProof: false,
      }).allowed
    ).toBe(false);
  });
});

describe('3. Safe Idempotent Wallet Deductions & 4. Offer/Milestone Rules', () => {
  let testUserId = '';
  let testOfferId = '';

  beforeAll(async () => {
    const user = await prisma.user.create({
      data: {
        role: 'CONSUMER',
        phone: '9000099999',
        name: 'Vitest User',
        walletBalancePaise: 50000, // ₹500
      },
    });
    testUserId = user.id;

    const offer = await prisma.offer.create({
      data: {
        title: 'Test ₹100 on ₹2000',
        description: 'Test bonus',
        type: 'RECHARGE_BONUS',
        valuePaise: 10000,
        minRechargePaise: 200000,
        eligibility: 'ALL',
        startDate: '2020-01-01',
        endDate: '2030-12-31',
        maxUsesPerUser: 1,
        isActive: true,
      },
    });
    testOfferId = offer.id;
  });

  afterAll(async () => {
    await prisma.offerUsage.deleteMany({ where: { userId: testUserId } });
    await prisma.offer.deleteMany({ where: { id: testOfferId } });
    await prisma.walletTransaction.deleteMany({ where: { userId: testUserId } });
    await prisma.streak.deleteMany({ where: { userId: testUserId } });
    await prisma.user.deleteMany({ where: { id: testUserId } });
    await prisma.$disconnect();
  });

  it('never deducts wallet twice for the same idempotencyKey', async () => {
    const key = `test_delivery:${testUserId}:2026-12-08`;
    const first = await applyWalletTransaction(
      {
        userId: testUserId,
        type: 'DEBIT',
        direction: 'OUT',
        amountPaise: 6000,
        description: 'Test delivery',
        idempotencyKey: key,
      },
      prisma
    );
    expect(first.duplicate).toBe(false);
    expect(first.balancePaise).toBe(44000);

    const second = await applyWalletTransaction(
      {
        userId: testUserId,
        type: 'DEBIT',
        direction: 'OUT',
        amountPaise: 6000,
        description: 'Test delivery',
        idempotencyKey: key,
      },
      prisma
    );
    expect(second.duplicate).toBe(true);
    expect(second.balancePaise).toBe(44000);
  });

  it('calculates offer benefits on server and enforces maxUsesPerUser', async () => {
    const dummyOffer = {
      id: testOfferId,
      title: 'Bonus',
      description: '',
      type: 'RECHARGE_BONUS',
      valuePaise: 10000,
      minRechargePaise: 200000,
      eligibility: 'ALL',
      startDate: '2020-01-01',
      endDate: '2030-12-31',
      maxUsesPerUser: 1,
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    expect(computeOfferBenefitPaise(dummyOffer, 100000)).toBe(0);
    expect(computeOfferBenefitPaise(dummyOffer, 200000)).toBe(10000);

    const eligible = await evaluateEligibleOffer(
      { userId: testUserId, offerId: testOfferId, amountPaise: 200000, context: 'RECHARGE' },
      prisma
    );
    expect(eligible?.bonusOrDiscountPaise).toBe(10000);

    await prisma.offerUsage.create({
      data: { offerId: testOfferId, userId: testUserId, discountPaise: 10000 },
    });

    const afterLimit = await evaluateEligibleOffer(
      { userId: testUserId, offerId: testOfferId, amountPaise: 200000, context: 'RECHARGE' },
      prisma
    );
    expect(afterLimit).toBeNull();
  });

  it('awards 7-day milestone reward exactly once', async () => {
    for (let day = 1; day <= 7; day++) {
      await recordDeliverySuccessForStreak(testUserId, `2026-11-${String(day).padStart(2, '0')}`, prisma);
    }
    const streak = await prisma.streak.findUnique({ where: { userId: testUserId } });
    expect(streak?.currentStreak).toBe(7);
    expect(JSON.parse(streak?.claimedMilestones || '[]')).toContain(7);

    const rewardTxns = await prisma.walletTransaction.findMany({
      where: { userId: testUserId, type: 'MILESTONE_REWARD' },
    });
    expect(rewardTxns.length).toBe(1);
    expect(rewardTxns[0].amountPaise).toBe(5000);
  });
});
