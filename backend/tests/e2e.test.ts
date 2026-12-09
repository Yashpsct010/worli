import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import http from 'http';
import { createApp } from '../src/app';
import { prisma } from '../src/prisma';
import { addDaysIST, getISTDateString } from '../src/utils/ist';

describe('E2E Cross-Role Flow (Consumer + Rider + Admin)', () => {
  let server: http.Server;
  let baseUrl = '';

  beforeAll(async () => {
    const app = createApp();
    await new Promise<void>((resolve) => {
      server = app.listen(0, () => {
        const addr = server.address() as { port: number };
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    // Restore any skip created for tomorrow on test consumer 9800000001
    const consumer = await prisma.user.findUnique({ where: { phone: '9800000001' } });
    if (consumer) {
      const subs = await prisma.subscription.findMany({ where: { userId: consumer.id } });
      for (const s of subs) {
        await prisma.subscriptionOverride.deleteMany({
          where: { subscriptionId: s.id, date: { gte: getISTDateString() } },
        });
      }
      await prisma.offerUsage.deleteMany({
        where: { userId: consumer.id, referenceId: { startsWith: 'order_test_' } },
      });
    }
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await prisma.$disconnect();
  });

  async function login(phone: string) {
    const res = await fetch(`${baseUrl}/auth/verify-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone, otp: '123456' }),
    });
    expect(res.status).toBe(200);
    return (await res.json()) as { token: string; user: { id: string } };
  }

  it('reflects consumer skip in admin demand sheet and prevents duplicate Razorpay credits', async () => {
    const consumer = await login('9800000001');
    const admin = await login('9900000001');

    // 1. Check initial tomorrow demand
    const demandBeforeRes = await fetch(`${baseUrl}/admin/demand/tomorrow`, {
      headers: { Authorization: `Bearer ${admin.token}` },
    });
    const demandBefore = (await demandBeforeRes.json()) as {
      demand: Array<{ name: string; totalQuantity: number }>;
    };
    const cowMilkBefore = demandBefore.demand.find((d) => d.name === 'Cow Milk')?.totalQuantity ?? 0;
    expect(cowMilkBefore).toBeGreaterThan(0);

    // 2. Consumer skips next delivery (if before 8 PM IST, skips tomorrow)
    const subsRes = await fetch(`${baseUrl}/consumer/subscriptions`, {
      headers: { Authorization: `Bearer ${consumer.token}` },
    });
    const subsData = (await subsRes.json()) as {
      subscriptions: Array<{ id: string }>;
      istMeta: { isAfterCutoff: boolean; tomorrowIST: string };
    };
    const subId = subsData.subscriptions[0].id;

    const skipRes = await fetch(`${baseUrl}/consumer/subscriptions/${subId}/skip`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${consumer.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ date: subsData.istMeta.tomorrowIST }),
    });
    expect(skipRes.status).toBe(200);

    if (!subsData.istMeta.isAfterCutoff) {
      const demandAfterRes = await fetch(`${baseUrl}/admin/demand/tomorrow`, {
        headers: { Authorization: `Bearer ${admin.token}` },
      });
      const demandAfter = (await demandAfterRes.json()) as {
        demand: Array<{ name: string; totalQuantity: number }>;
      };
      const cowMilkAfter = demandAfter.demand.find((d) => d.name === 'Cow Milk')?.totalQuantity ?? 0;
      expect(cowMilkAfter).toBe(cowMilkBefore - 2);
    }

    // 3. Razorpay ₹2,000 recharge order + idempotent verify
    const orderRes = await fetch(`${baseUrl}/consumer/wallet/recharge/order`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${consumer.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ amountPaise: 200000 }),
    });
    expect(orderRes.status).toBe(200);
    const orderData = (await orderRes.json()) as {
      razorpayOrderId: string;
      appliedOffer: { bonusPaise: number } | null;
      totalCreditPaise: number;
    };
    expect(orderData.appliedOffer?.bonusPaise).toBe(10000); // ₹100 bonus
    expect(orderData.totalCreditPaise).toBe(210000);

    const verifyPayload = {
      razorpayOrderId: orderData.razorpayOrderId,
      razorpayPaymentId: `pay_e2e_${Date.now()}`,
      simulateTestPayment: true,
    };

    const verify1 = await fetch(`${baseUrl}/consumer/wallet/recharge/verify`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${consumer.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(verifyPayload),
    });
    const v1 = (await verify1.json()) as { ok: boolean; duplicate: boolean; balancePaise: number };
    expect(v1.ok).toBe(true);
    expect(v1.duplicate).toBe(false);

    // Duplicate verify must NOT credit twice
    const verify2 = await fetch(`${baseUrl}/consumer/wallet/recharge/verify`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${consumer.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(verifyPayload),
    });
    const v2 = (await verify2.json()) as { ok: boolean; duplicate: boolean; balancePaise: number };
    expect(v2.duplicate).toBe(true);
    expect(v2.balancePaise).toBe(v1.balancePaise);

    // Unused variable check
    expect(addDaysIST(getISTDateString(), 1)).toBeTruthy();
  });
});
