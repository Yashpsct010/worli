import crypto from 'crypto';

const RAZORPAY_KEY_ID = process.env.RAZORPAY_KEY_ID || 'rzp_test_1DP5mmOlF5G5ag';
const RAZORPAY_KEY_SECRET = process.env.RAZORPAY_KEY_SECRET || 'rzp_test_secret_demo_key_123456';
const RAZORPAY_WEBHOOK_SECRET = process.env.RAZORPAY_WEBHOOK_SECRET || 'rzp_webhook_secret_demo_123456';
const RAZORPAY_MODE = process.env.RAZORPAY_MODE || 'mock';

export interface CreateOrderResult {
  razorpayOrderId: string;
  amountPaise: number;
  currency: string;
  keyId: string;
  mode: string;
}

/**
 * Creates a Razorpay order on the server.
 * When RAZORPAY_MODE === 'live_test' (real Razorpay test API keys), calls Razorpay REST API.
 * Otherwise creates a deterministic test-mode order for offline/local/demo testing.
 */
export async function createRazorpayOrder(
  amountPaise: number,
  receipt: string
): Promise<CreateOrderResult> {
  if (RAZORPAY_MODE === 'live_test') {
    const auth = Buffer.from(`${RAZORPAY_KEY_ID}:${RAZORPAY_KEY_SECRET}`).toString('base64');
    const resp = await fetch('https://api.razorpay.com/v1/orders', {
      method: 'POST',
      headers: {
        Authorization: `Basic ${auth}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        amount: amountPaise,
        currency: 'INR',
        receipt,
      }),
    });
    if (!resp.ok) {
      const errText = await resp.text();
      throw new Error(`Razorpay order creation failed: ${errText}`);
    }
    const data = (await resp.json()) as { id: string; amount: number; currency: string };
    return {
      razorpayOrderId: data.id,
      amountPaise: data.amount,
      currency: data.currency,
      keyId: RAZORPAY_KEY_ID,
      mode: 'live_test',
    };
  }

  const orderId = `order_test_${crypto.randomBytes(8).toString('hex')}`;
  return {
    razorpayOrderId: orderId,
    amountPaise,
    currency: 'INR',
    keyId: RAZORPAY_KEY_ID,
    mode: 'mock',
  };
}

/**
 * Computes expected HMAC-SHA256 signature for Razorpay payment verification.
 */
export function generateRazorpaySignature(orderId: string, paymentId: string): string {
  return crypto
    .createHmac('sha256', RAZORPAY_KEY_SECRET)
    .update(`${orderId}|${paymentId}`)
    .digest('hex');
}

/**
 * Verifies Razorpay checkout signature on the server using timing-safe comparison.
 */
export function verifyRazorpaySignature(
  orderId: string,
  paymentId: string,
  signature: string
): boolean {
  const expected = generateRazorpaySignature(orderId, paymentId);
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(signature, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Verifies Razorpay webhook X-Razorpay-Signature header.
 */
export function verifyRazorpayWebhookSignature(rawBody: string, signature: string): boolean {
  const expected = crypto
    .createHmac('sha256', RAZORPAY_WEBHOOK_SECRET)
    .update(rawBody)
    .digest('hex');
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(signature, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}
