// Ouvre le portail client Stripe (moyen de paiement, factures, changement ou résiliation).
// POST /api/billing/portal
import type { Config } from "@netlify/functions";
import {
  appOrigin,
  bearerToken,
  failure,
  getStripe,
  isSameOrigin,
  json,
  readOwnSubscription,
  verifyUser,
} from "../../lib/billing.js";

export default async (req: Request) => {
  if (!isSameOrigin(req)) return json({ error: "origine_refusee", message: "Origine non autorisée." }, 403);
  try {
    const token = bearerToken(req);
    const user = await verifyUser(token);
    if (!user || !token) {
      return json({ error: "connexion_requise", message: "Connectez-vous à votre compte ShopPilot." }, 401);
    }
    const stripe = getStripe();
    const row = await readOwnSubscription(user, token);
    if (!row?.stripe_customer_id) {
      return json({ error: "aucun_client", message: "Aucun abonnement Stripe n'est associé à ce compte." }, 404);
    }
    const session = await stripe.billingPortal.sessions.create({
      customer: row.stripe_customer_id,
      return_url: `${appOrigin(req)}/index.html#forfaits`,
      locale: "fr",
    });
    return json({ url: session.url });
  } catch (error) {
    return failure(error, "portail");
  }
};

export const config: Config = {
  path: "/api/billing/portal",
  method: "POST",
};
