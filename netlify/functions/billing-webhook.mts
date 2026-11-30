// Webhook Stripe : signature vérifiée sur le corps brut avec STRIPE_WEBHOOK_SECRET.
// POST /api/billing/webhook
// Seul ce webhook écrit dans billing_subscriptions, via la clé service_role Supabase.
// L'abonnement est toujours relu chez Stripe : l'ordre d'arrivée des événements
// n'a donc pas d'importance et un événement rejoué est sans effet.
import type { Config } from "@netlify/functions";
import type Stripe from "stripe";
import {
  BillingConfigError,
  applySubscription,
  findUserByCustomer,
  getStripe,
  getWebhookSecret,
  isUserId,
  json,
  planForPrice,
} from "../../lib/billing.js";

const SUBSCRIPTION_EVENTS = new Set([
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "customer.subscription.paused",
  "customer.subscription.resumed",
]);

const idOf = (value: string | { id: string } | null | undefined) =>
  typeof value === "string" ? value : (value?.id ?? null);

async function syncSubscription(stripe: Stripe, subscriptionId: string, hintUserId?: string | null) {
  const sub = await stripe.subscriptions.retrieve(subscriptionId);
  const customerId = idOf(sub.customer as string | { id: string });

  let userId: string | null = isUserId(sub.metadata?.supabase_user_id) ? sub.metadata.supabase_user_id : null;
  if (!userId && isUserId(hintUserId)) userId = hintUserId;
  if (!userId && customerId) userId = await findUserByCustomer(customerId);
  if (!userId) {
    console.warn("Webhook Stripe : abonnement sans compte ShopPilot associé, ignoré");
    return;
  }

  const item = sub.items?.data?.[0];
  const priceId = item?.price?.id ?? null;
  const mapped = planForPrice(priceId);
  if (!mapped) console.warn("Webhook Stripe : Price ID non reconnu, aucun forfait attribué");
  const periodEnd = (item as { current_period_end?: number } | undefined)?.current_period_end;

  await applySubscription({
    userId,
    customerId,
    subscriptionId: sub.id,
    plan: mapped?.plan ?? null,
    interval: mapped?.interval ?? null,
    status: sub.status,
    priceId,
    cancelAtPeriodEnd: Boolean(sub.cancel_at_period_end || sub.cancel_at),
    currentPeriodEnd: periodEnd ? new Date(periodEnd * 1000) : null,
  });
}

export default async (req: Request) => {
  let stripe: Stripe;
  let secret: string;
  try {
    stripe = getStripe();
    secret = getWebhookSecret();
  } catch (error) {
    console.error("Webhook Stripe :", error instanceof BillingConfigError ? "configuration incomplète" : "erreur");
    return json({ error: "configuration_incomplete" }, 503);
  }

  const signature = req.headers.get("stripe-signature");
  if (!signature) return json({ error: "signature_absente" }, 400);
  const rawBody = await req.text();

  let event: Stripe.Event;
  try {
    event = await stripe.webhooks.constructEventAsync(rawBody, signature, secret);
  } catch {
    console.warn("Webhook Stripe : signature invalide");
    return json({ error: "signature_invalide" }, 400);
  }

  try {
    if (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") {
      const session = event.data.object as Stripe.Checkout.Session;
      const subscriptionId = session.mode === "subscription" ? idOf(session.subscription as string | null) : null;
      if (subscriptionId) await syncSubscription(stripe, subscriptionId, session.client_reference_id);
    } else if (SUBSCRIPTION_EVENTS.has(event.type)) {
      const sub = event.data.object as Stripe.Subscription;
      await syncSubscription(stripe, sub.id);
    } else if (event.type === "invoice.paid" || event.type === "invoice.payment_failed") {
      const invoice = event.data.object as unknown as {
        parent?: { subscription_details?: { subscription?: string | { id: string } | null } | null } | null;
        subscription?: string | { id: string } | null;
      };
      const subscriptionId = idOf(invoice.parent?.subscription_details?.subscription ?? invoice.subscription ?? null);
      if (subscriptionId) await syncSubscription(stripe, subscriptionId);
    }
    return json({ received: true });
  } catch (error) {
    // 500 : Stripe renverra l'événement plus tard.
    console.error("Webhook Stripe : synchronisation impossible", (error as { code?: string })?.code || "");
    return json({ error: "synchronisation_impossible" }, 500);
  }
};

export const config: Config = {
  path: "/api/billing/webhook",
  method: "POST",
};
