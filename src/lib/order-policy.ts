/**
 * Order lifecycle policy (S-R12, owner decision 2026-12-09).
 *
 *   pending_payment -> processing -> shipped -> delivered -> completed
 *                                                  |
 *                                                  +-> refund_requested -> refunded | completed
 *
 * - Buyer confirms delivery (`delivered`) and then has REFUND_WINDOW_MS to request a refund.
 * - After the window with no request, the order auto-completes (cron).
 * - Refunds use reverse_transfer + refund_application_fee (see /api/admin/refund).
 * - Connected accounts get a 48h payout delay (PAYOUT_DELAY_DAYS = 2; Stripe's minimum for US).
 */
export const REFUND_WINDOW_MS = 48 * 60 * 60 * 1000;
export const PAYOUT_DELAY_DAYS = 2;
