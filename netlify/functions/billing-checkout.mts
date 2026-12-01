// Crée une session Stripe Checkout (abonnement) pour le propriétaire connecté.
// POST /api/billing/checkout  { plan: "solo"|"pro"|"team", interval: "month"|"year" }
// Le Price ID est choisi côté serveur via une correspondance fixe vers les variables Netlify.
import type { Config } from "@netlify/functions";
import {
  BLOCKING_STATUSES,
  TRIAL_DAYS,
  appOrigin,
  bearerToken,
  configSummary,
  failure,
  getPriceId,
  getStripe,
  isInterval,
  isPlan,
  isSameOrigin,
  isTrialEligible,
  json,
  linkCustomer,
  readOwnSubscription,
  verifyUser,
} from "../../lib/billing.js";

export default async (req: Request) => {
  if (!isSameOrigin(req)) return json({ error: "origine_refusee", message: "Origine non autorisée." }, 403);

  let body: { plan?: unknown; interval?: unknown };
  try {
    body = await req.json();
  } catch {
    return json({ error: "requete_invalide", message: "Requête invalide." }, 400);
  }
  const { plan, interval } = body;
  if (!isPlan(plan) || !isInterval(interval)) {
    return json({ error: "forfait_invalide", message: "Forfait ou périodicité inconnus." }, 400);
  }

  try {
    const token = bearerToken(req);
    const user = await verifyUser(token);
    if (!user || !token) {
      return json({ error: "connexion_requise", message: "Connectez-vous à votre compte ShopPilot." }, 401);
    }

    const priceId = getPriceId(plan, interval);
    if (!priceId || !configSummary().checkout) {
      return json(
        { error: "configuration_incomplete", message: "Ce forfait n'est pas encore disponible au paiement en ligne." },
        503,
      );
    }
    const stripe = getStripe();

    const current = await readOwnSubscription(user, token);
    if (current && BLOCKING_STATUSES.has(current.status) && current.stripe_subscription_id) {
      return json(
        {
          error: "abonnement_existant",
          message: "Vous avez déjà un abonnement. Utilisez « Gérer mon abonnement » pour changer de forfait.",
        },
        409,
      );
    }

    let customerId = current?.stripe_customer_id ?? null;
    if (!customerId) {
      const customer = await stripe.customers.create(
        { email: user.email, metadata: { supabase_user_id: user.id } },
        { idempotencyKey: `shoppilot-customer-${user.id}` },
      );
      // En cas de requêtes simultanées, la base conserve le premier client enregistré.
      customerId = await linkCustomer(user.id, customer.id);
    }

    // Éligibilité recalculée côté serveur (jamais fournie par le navigateur).
    const trial = await isTrialEligible(stripe, user, current);

    // Une seule session Checkout ouverte à la fois : empêche d'ouvrir plusieurs
    // essais en parallèle. Un checkout abandonné est simplement expiré ici.
    const open = await stripe.checkout.sessions.list({ customer: customerId, status: "open", limit: 10 });
    for (const s of open.data) await stripe.checkout.sessions.expire(s.id);

    const origin = appOrigin(req);
    const metadata = { supabase_user_id: user.id, plan, interval, trial: trial ? String(TRIAL_DAYS) : "0" };
    const session = await stripe.checkout.sessions.create({
      mode: "subscription",
      customer: customerId,
      client_reference_id: user.id,
      line_items: [{ price: priceId, quantity: 1 }],
      metadata,
      // Carte toujours demandée, même pendant l'essai (docs Stripe « free trials »).
      payment_method_collection: "always",
      subscription_data: trial
        ? {
            metadata,
            trial_period_days: TRIAL_DAYS,
            // Sans moyen de paiement à la fin de l'essai, l'abonnement est annulé (jamais d'accès gratuit prolongé).
            trial_settings: { end_behavior: { missing_payment_method: "cancel" } },
          }
        : { metadata },
      locale: "fr",
      allow_promotion_codes: true,
      success_url: `${origin}/index.html?abonnement=succes#forfaits`,
      cancel_url: `${origin}/index.html?abonnement=annule#forfaits`,
    });
    if (!session.url) throw new Error("URL Checkout absente");
    return json({ url: session.url, trial });
  } catch (error) {
    return failure(error, "checkout");
  }
};

export const config: Config = {
  path: "/api/billing/checkout",
  method: "POST",
};
