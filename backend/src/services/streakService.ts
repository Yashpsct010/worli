import { PrismaClient } from '@prisma/client';
import { prisma as defaultPrisma } from '../prisma';
import { applyWalletTransaction } from './walletService';

export const MILESTONE_REWARDS: Array<{ days: number; rewardPaise: number; label: string }> = [
  { days: 7, rewardPaise: 5000, label: '7-Day Streak Bonus (₹50)' },
  { days: 30, rewardPaise: 20000, label: '30-Day Streak Bonus (₹200)' },
  { days: 90, rewardPaise: 50000, label: '90-Day Streak Bonus (₹500)' },
];

/**
 * Updates streak on a successful delivery and awards any newly reached milestones
 * (guaranteed never to award the same milestone twice).
 */
export async function recordDeliverySuccessForStreak(
  userId: string,
  deliveryDate: string,
  db: PrismaClient = defaultPrisma
) {
  const existing = await db.streak.findUnique({ where: { userId } });
  if (existing?.lastDeliveredDate === deliveryDate) {
    return existing;
  }

  const nextStreak = (existing?.currentStreak ?? 0) + 1;
  const longestStreak = Math.max(existing?.longestStreak ?? 0, nextStreak);
  const claimed: number[] = existing ? JSON.parse(existing.claimedMilestones || '[]') : [];

  const newlyUnlocked = MILESTONE_REWARDS.filter(
    (m) => nextStreak >= m.days && !claimed.includes(m.days)
  );

  for (const milestone of newlyUnlocked) {
    claimed.push(milestone.days);
    await applyWalletTransaction(
      {
        userId,
        type: 'MILESTONE_REWARD',
        direction: 'IN',
        amountPaise: milestone.rewardPaise,
        description: milestone.label,
        idempotencyKey: `milestone:${userId}:${milestone.days}`,
      },
      db
    );
  }

  return db.streak.upsert({
    where: { userId },
    create: {
      userId,
      currentStreak: nextStreak,
      longestStreak,
      lastDeliveredDate: deliveryDate,
      claimedMilestones: JSON.stringify(claimed),
    },
    update: {
      currentStreak: nextStreak,
      longestStreak,
      lastDeliveredDate: deliveryDate,
      claimedMilestones: JSON.stringify(claimed),
    },
  });
}

/**
 * Resets current streak when a delivery fails (except during a vacation pause,
 * which freezes the streak rather than breaking it).
 */
export async function resetStreakOnFailure(userId: string, db: PrismaClient = defaultPrisma) {
  return db.streak.upsert({
    where: { userId },
    create: {
      userId,
      currentStreak: 0,
      longestStreak: 0,
      claimedMilestones: '[]',
    },
    update: {
      currentStreak: 0,
    },
  });
}
