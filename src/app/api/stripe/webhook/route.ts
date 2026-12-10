import { NextRequest, NextResponse } from 'next/server';
import Stripe from 'stripe';
import { getStripe } from '@/lib/stripe';
import { env } from '@/lib/env';
import {
  setPremium,
  getUserByStripeCustomer,
  markOrderPaid,
  markOrderRefunded,
  getOrderByPaymentIntent,
  setOrderPaymentIntent,
  updateOrderShippingAddress,
  getOrderById,
  getItemById,
  createNotification,
  getUserByStripeAccount,
  setStripeAccountReady,
  markResellListingSold,
  claimWebhookEvent,
  markWebhookEventDone,
  releaseWebhookEvent,
  cancelOrderAndReleaseItem,
  cancelResellOrderAndReleaseListing,
} from '@/lib/db';

// 31 days from now in ms — premium window, refreshed on each invoice.paid
const PREMIUM_MS = 31 * 24 * 3600 * 1000;

const customerId = (obj: unknown): string | null =>
  typeof (obj as { customer?: unknown }).customer === 'string'
    ? (obj as { customer: string }).customer
    : null;

/**
 * Refund a payment that arrived for an order we had already cancelled and released
 * (the buyer paid after the reservation expired). Without this the order would stay
 * cancelled while the buyer is charged. Idempotent via the key.
 */
async function refundLatePayment(stripe: Stripe, orderId: string, paymentIntent: unknown) {
  if (typeof paymentIntent !== 'string') {
    console.error(`[webhook] order ${orderId} paid after cancellation but the session has no payment_intent; refund manually`);
    return;
  }
  await stripe.refunds.create(
    { payment_intent: paymentIntent, reverse_transfer: true, refund_application_fee: true },
    { idempotencyKey: `late_payment_refund_${orderId}` },
  );
  console.warn(`[webhook] order ${orderId} was paid after it was cancelled; payment ${paymentIntent} refunded`);
}

export async function POST(req: NextRequest) {
  const body = await req.text();
  const sig = req.headers.get('stripe-signature');
  if (!sig) return NextResponse.json({ error: 'Missing signature' }, { status: 400 });

  let secret: string;
  try {
    secret = env.stripeWebhookSecret;
  } catch (err) {
    // Misconfiguration, not a bad request: say so in the logs instead of reporting every event as a bad signature.
    console.error('[webhook] STRIPE_WEBHOOK_SECRET is not set; rejecting all events', err);
    return NextResponse.json({ error: 'Webhook not configured' }, { status: 500 });
  }

  const stripe = getStripe();
  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(body, sig, secret);
  } catch {
    return NextResponse.json({ error: 'Invalid signature' }, { status: 400 });
  }

  // ── Idempotency: claim the event (processing -> done) ────────────────────
  // 'done'       -> already handled, acknowledge.
  // 'busy'       -> another delivery is mid-flight; 503 so Stripe retries later.
  // 'claimed'    -> we process it. If we die mid-way the claim goes stale and a
  //                 later retry takes over (WEBHOOK_CLAIM_TIMEOUT_MS), so the event
  //                 is never lost. Handlers are idempotent (conditional writes,
  //                 deterministic notification ids) so a takeover is safe.
  const claim = await claimWebhookEvent(event.id);
  if (claim === 'done') return NextResponse.json({ received: true });
  if (claim === 'busy') return NextResponse.json({ error: 'Event in progress' }, { status: 503 });

  try {
  switch (event.type) {

    // ── Checkout completed ────────────────────────────────────────────────────
    case 'checkout.session.completed':
    case 'checkout.session.async_payment_succeeded': {
      const session = event.data.object as Stripe.Checkout.Session;
      const meta = session.metadata ?? {};
      const cid = typeof session.customer === 'string' ? session.customer : null;

      // Completed != paid for delayed payment methods; wait for async_payment_succeeded.
      if (session.payment_status !== 'paid' && session.payment_status !== 'no_payment_required') break;

      if (meta.type === 'item_purchase') {
        // ── Item purchase ────────────────────────────────────────────────────
        const { orderId, buyerId, sellerId, itemId } = meta;
        if (!orderId) break;

        // Conditional write: only an order still awaiting payment becomes 'processing'.
        // If it was already cancelled and the item released, refund instead of un-cancelling.
        const paid = await markOrderPaid(orderId);
        if (!paid) {
          const current = await getOrderById(orderId);
          if (current?.status === 'cancelled') await refundLatePayment(stripe, orderId, session.payment_intent);
          break;
        }
        // Keep the PaymentIntent so the order can be refunded later (S-R12)
        if (typeof session.payment_intent === 'string') await setOrderPaymentIntent(orderId, session.payment_intent);

        // Persist shipping address collected during checkout
        const addr = session.collected_information?.shipping_details?.address
          ?? session.customer_details?.address;
        if (addr) {
          const parts = [addr.line1, addr.line2, addr.city, addr.state, addr.postal_code, addr.country].filter(Boolean);
          await updateOrderShippingAddress(orderId, parts.join(', '));
        }

        // Fire notifications for both parties
        const [order, item] = await Promise.all([
          getOrderById(orderId),
          getItemById(itemId),
        ]);
        const now = Date.now();
        await Promise.all([
          createNotification({
            id: `notif_${event.id}_buyer`,
            userId: buyerId,
            type: 'order',
            title: `Payment confirmed for ${item?.title ?? 'your item'}`,
            body: `Your order of $${order?.amount ?? ''} is being prepared by the seller.`,
            payload: JSON.stringify({ orderId, itemId }),
            createdAt: now,
          }),
          createNotification({
            id: `notif_${event.id}_seller`,
            userId: sellerId,
            type: 'order',
            title: `New sale — ${item?.title ?? 'item'} sold`,
            body: `Payment of $${order?.amount ?? ''} received. Please ship soon.`,
            payload: JSON.stringify({ orderId, itemId }),
            createdAt: now,
          }),
        ]);

      } else if (meta.type === 'resell_purchase') {
        // ── Resell purchase ──────────────────────────────────────────────────
        const { orderId, buyerId, sellerId, itemId, resellListingId } = meta;
        if (!orderId) break;

        const paid = await markOrderPaid(orderId);
        if (!paid) {
          const current = await getOrderById(orderId);
          if (current?.status === 'cancelled') await refundLatePayment(stripe, orderId, session.payment_intent);
          break;
        }
        // Keep the PaymentIntent so the order can be refunded later (S-R12)
        if (typeof session.payment_intent === 'string') await setOrderPaymentIntent(orderId, session.payment_intent);

        // Mark the resell listing as sold
        if (resellListingId) {
          await markResellListingSold(resellListingId);
        }

        // Persist shipping address
        const addr = session.collected_information?.shipping_details?.address
          ?? session.customer_details?.address;
        if (addr) {
          const parts = [addr.line1, addr.line2, addr.city, addr.state, addr.postal_code, addr.country].filter(Boolean);
          await updateOrderShippingAddress(orderId, parts.join(', '));
        }

        const [order, item] = await Promise.all([
          getOrderById(orderId),
          getItemById(itemId),
        ]);
        const now2 = Date.now();
        await Promise.all([
          createNotification({
            id: `notif_${event.id}_buyer`,
            userId: buyerId,
            type: 'order',
            title: `Payment confirmed for ${item?.title ?? 'your item'}`,
            body: `Your resell purchase of $${order?.amount ?? ''} is confirmed.`,
            payload: JSON.stringify({ orderId, itemId }),
            createdAt: now2,
          }),
          createNotification({
            id: `notif_${event.id}_seller`,
            userId: sellerId,
            type: 'order',
            title: `Resale sold — ${item?.title ?? 'item'}`,
            body: `Payment of $${order?.amount ?? ''} received. Please ship soon.`,
            payload: JSON.stringify({ orderId, itemId }),
            createdAt: now2,
          }),
        ]);

      } else if (meta.userId && session.subscription) {
        // ── Subscription ─────────────────────────────────────────────────────
        await setPremium(meta.userId, true, Date.now() + PREMIUM_MS, cid ?? undefined);
      }
      break;
    }

    // ── Checkout abandoned / expired ──────────────────────────────────────────
    // The buyer never paid within the session's expires_at window. Release the
    // reservation created at checkout time so the listing doesn't stay bricked.
    // cancelOrder* are no-ops if the order already advanced past pending_payment.
    case 'checkout.session.expired':
    case 'checkout.session.async_payment_failed': {
      const session = event.data.object as Stripe.Checkout.Session;
      const meta = session.metadata ?? {};
      if (meta.type === 'item_purchase' && meta.orderId) {
        await cancelOrderAndReleaseItem(meta.orderId);
      } else if (meta.type === 'resell_purchase' && meta.orderId && meta.resellListingId) {
        await cancelResellOrderAndReleaseListing(meta.orderId, meta.resellListingId);
      }
      break;
    }

    // ── Subscription renewal ──────────────────────────────────────────────────
    case 'invoice.paid': {
      const invoice = event.data.object as Stripe.Invoice;
      const cid2 = customerId(invoice);
      if (cid2) {
        const user = await getUserByStripeCustomer(cid2);
        if (user) await setPremium(user.id, true, Date.now() + PREMIUM_MS);
      }
      break;
    }

    // ── Subscription ended ────────────────────────────────────────────────────
    // Premium is removed only when the subscription itself ends. invoice.payment_failed
    // is deliberately NOT handled: Stripe retries on its own schedule and moves the
    // subscription to canceled/unpaid if all retries fail, which arrives as these events.
    case 'customer.subscription.deleted':
    case 'customer.subscription.updated': {
      const sub = event.data.object as Stripe.Subscription;
      const ended = event.type === 'customer.subscription.deleted'
        || ['canceled', 'unpaid', 'incomplete_expired'].includes(sub.status);
      const cid3 = customerId(sub);
      if (ended && cid3) {
        const user = await getUserByStripeCustomer(cid3);
        if (user) await setPremium(user.id, false);
      }
      break;
    }

    // ── Refunds and disputes (e.g. issued from the Stripe dashboard) ──────────
    case 'charge.refunded': {
      const charge = event.data.object as Stripe.Charge;
      const pi = typeof charge.payment_intent === 'string' ? charge.payment_intent : null;
      if (!pi || !charge.refunded) break; // only react to full refunds; partial refunds are handled by hand
      const order = await getOrderByPaymentIntent(pi);
      if (!order) break;
      // Conditional: no-op if the app already recorded it (admin refund endpoint) or the order was never live.
      const changed = await markOrderRefunded(order.id);
      if (!changed) break;
      const now = Date.now();
      await Promise.all([
        createNotification({
          id: `notif_${event.id}_buyer`, userId: order.buyerId, type: 'order',
          title: 'Refund issued', body: 'Your payment is being returned to your original payment method.',
          payload: JSON.stringify({ orderId: order.id, itemId: order.itemId }), createdAt: now,
        }),
        createNotification({
          id: `notif_${event.id}_seller`, userId: order.sellerId, type: 'order',
          title: 'Order refunded', body: 'This order was refunded to the buyer.',
          payload: JSON.stringify({ orderId: order.id, itemId: order.itemId }), createdAt: now,
        }),
      ]);
      break;
    }

    case 'charge.dispute.created': {
      const dispute = event.data.object as Stripe.Dispute;
      const pi = typeof dispute.payment_intent === 'string' ? dispute.payment_intent : null;
      console.error(`[webhook] DISPUTE ${dispute.id} opened (reason: ${dispute.reason}, amount: ${dispute.amount}) for payment ${pi ?? 'unknown'}; respond in the Stripe dashboard before the evidence deadline`);
      const order = pi ? await getOrderByPaymentIntent(pi) : null;
      if (order) {
        await createNotification({
          id: `notif_${event.id}_seller`, userId: order.sellerId, type: 'order',
          title: 'Payment disputed', body: 'The buyer disputed this payment with their bank. Please do not ship further items on this order until it is resolved.',
          payload: JSON.stringify({ orderId: order.id, itemId: order.itemId, disputeId: dispute.id }), createdAt: Date.now(),
        });
      }
      break;
    }

    // ── PaymentIntent outcomes ────────────────────────────────────────────────
    // Orders are finalised from checkout.session.* above. These are logged so a failed or
    // unexpected payment is visible; coin-flip reconciliation (S-03b) would hook in here if
    // that feature is ever enabled.
    case 'payment_intent.succeeded':
    case 'payment_intent.payment_failed': {
      const pi = event.data.object as Stripe.PaymentIntent;
      if (event.type === 'payment_intent.payment_failed') {
        console.warn(`[webhook] payment_intent.payment_failed ${pi.id}: ${pi.last_payment_error?.message ?? 'unknown reason'}`);
      }
      break;
    }

    // ── Connect account status changed ────────────────────────────────────────
    // Fires whenever a seller finishes onboarding, a requirement clears, or
    // Stripe flags a restriction. We cache the ready-state in our DB so the
    // checkout API can fail fast without round-tripping Stripe.
    case 'account.updated': {
      const account = event.data.object as Stripe.Account;
      const user = await getUserByStripeAccount(account.id);
      if (user) {
        const ready = !!(account.charges_enabled && account.payouts_enabled && account.details_submitted);
        if (ready !== user.stripeAccountReady) {
          await setStripeAccountReady(user.id, ready);
          if (ready) {
            await createNotification({
              id: `notif_${event.id}`,
              userId: user.id,
              type: 'order',
              title: 'Payouts unlocked 🎉',
              body: 'Your Stripe account is verified. You can now accept payments on your listings.',
              payload: JSON.stringify({}),
              createdAt: Date.now(),
            });
          }
        }
      }
      break;
    }
  }
  } catch (err) {
    // Processing failed — release the claim so Stripe's retry reprocesses the
    // event, and return 500 so Stripe knows to retry.
    await releaseWebhookEvent(event.id);
    console.error(`Webhook handler failed for event ${event.id} (${event.type}):`, err);
    return NextResponse.json({ error: 'Handler failed' }, { status: 500 });
  }

  await markWebhookEventDone(event.id);
  return NextResponse.json({ received: true });
}
