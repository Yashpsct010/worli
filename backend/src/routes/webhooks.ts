import { Router } from 'express';
import { prisma } from '../prisma';
import { verifyRazorpayWebhookSignature } from '../services/razorpayService';
import { applyWalletTransaction } from '../services/walletService';

const router = Router();

router.post('/razorpay', async (req, res) => {
  const signature = req.headers['x-razorpay-signature'] as string | undefined;
  const rawBody = JSON.stringify(req.body);

  if (!signature || !verifyRazorpayWebhookSignature(rawBody, signature)) {
    res.status(400).json({ error: 'Invalid webhook signature' });
    return;
  }

  const event = req.body?.event;
  if (event === 'payment.captured') {
    const payment = req.body?.payload?.payment?.entity;
    const orderId = payment?.order_id as string | undefined;
    const paymentId = payment?.id as string | undefined;

    if (orderId && paymentId) {
      const rzpOrder = await prisma.razorpayOrder.findUnique({
        where: { razorpayOrderId: orderId },
      });

      if (rzpOrder && rzpOrder.status !== 'PAID') {
        await prisma.razorpayOrder.update({
          where: { id: rzpOrder.id },
          data: { status: 'PAID' },
        });

        await applyWalletTransaction({
          userId: rzpOrder.userId,
          type: 'CREDIT',
          direction: 'IN',
          amountPaise: rzpOrder.amountPaise,
          description: 'Wallet recharge via Razorpay',
          idempotencyKey: `rzp_credit:${orderId}`,
          razorpayOrderId: orderId,
          razorpayPaymentId: paymentId,
        });

        if (rzpOrder.bonusPaise > 0 && rzpOrder.offerId) {
          await applyWalletTransaction({
            userId: rzpOrder.userId,
            type: 'OFFER_BONUS',
            direction: 'IN',
            amountPaise: rzpOrder.bonusPaise,
            description: 'Recharge offer bonus',
            idempotencyKey: `rzp_bonus:${orderId}`,
            razorpayOrderId: orderId,
            razorpayPaymentId: paymentId,
          });
        }
      }
    }
  }

  res.json({ received: true });
});

export default router;
