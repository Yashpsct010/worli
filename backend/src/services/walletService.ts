import { PrismaClient } from '@prisma/client';
import { prisma as defaultPrisma } from '../prisma';

export interface WalletAdjustmentInput {
  userId: string;
  type: 'CREDIT' | 'DEBIT' | 'OFFER_BONUS' | 'REFUND' | 'MANUAL_CREDIT' | 'MANUAL_DEBIT' | 'MILESTONE_REWARD';
  direction: 'IN' | 'OUT';
  amountPaise: number;
  description: string;
  reason?: string;
  idempotencyKey: string;
  razorpayOrderId?: string;
  razorpayPaymentId?: string;
}

/**
 * Applies a wallet credit or debit idempotently inside a database transaction.
 * If a transaction with the same `idempotencyKey` already exists, returns it without
 * modifying the user's balance (safe against duplicate delivery marks or webhook retries).
 */
export async function applyWalletTransaction(
  input: WalletAdjustmentInput,
  db: PrismaClient = defaultPrisma
) {
  if (input.amountPaise <= 0) {
    throw new Error('Wallet transaction amount must be positive');
  }

  return db.$transaction(async (tx) => {
    const existing = await tx.walletTransaction.findUnique({
      where: { idempotencyKey: input.idempotencyKey },
    });

    if (existing) {
      const user = await tx.user.findUniqueOrThrow({ where: { id: input.userId } });
      return { transaction: existing, balancePaise: user.walletBalancePaise, duplicate: true };
    }

    const delta = input.direction === 'IN' ? input.amountPaise : -input.amountPaise;

    const updatedUser = await tx.user.update({
      where: { id: input.userId },
      data: {
        walletBalancePaise: { increment: delta },
      },
    });

    const transaction = await tx.walletTransaction.create({
      data: {
        userId: input.userId,
        type: input.type,
        direction: input.direction,
        amountPaise: input.amountPaise,
        description: input.description,
        reason: input.reason,
        idempotencyKey: input.idempotencyKey,
        razorpayOrderId: input.razorpayOrderId,
        razorpayPaymentId: input.razorpayPaymentId,
      },
    });

    return {
      transaction,
      balancePaise: updatedUser.walletBalancePaise,
      duplicate: false,
    };
  });
}

/**
 * Estimates daily subscription spend in paise to warn when balance covers < 2 days.
 */
export async function getLowBalanceStatus(userId: string, db: PrismaClient = defaultPrisma) {
  const user = await db.user.findUniqueOrThrow({
    where: { id: userId },
    include: {
      subscriptions: {
        where: { status: 'ACTIVE' },
        include: { product: true },
      },
    },
  });

  const dailySpendPaise = user.subscriptions.reduce((sum, sub) => {
    const multiplier = sub.frequency === 'ALTERNATE_DAYS' ? 0.5 : 1;
    return sum + Math.round(sub.product.pricePaise * sub.quantity * multiplier);
  }, 0);

  const twoDaysRequiredPaise = dailySpendPaise * 2;
  const isLowBalance = dailySpendPaise > 0 && user.walletBalancePaise < twoDaysRequiredPaise;

  return {
    balancePaise: user.walletBalancePaise,
    dailySpendPaise,
    twoDaysRequiredPaise,
    daysCovered: dailySpendPaise > 0 ? Math.floor(user.walletBalancePaise / dailySpendPaise) : null,
    isLowBalance,
  };
}
