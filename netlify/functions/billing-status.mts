// Statut de l'abonnement du propriétaire connecté et état de la configuration.
// GET /api/billing/status  (Authorization: Bearer <jeton Supabase> facultatif)
// Ne renvoie que des booléens de configuration : aucune clé ni Price ID.
import type { Config } from "@netlify/functions";
import {
  ENTITLED_STATUSES,
  bearerToken,
  configSummary,
  failure,
  json,
  readOwnSubscription,
  verifyUser,
} from "../../lib/billing.js";

export default async (req: Request) => {
  const config = configSummary();
  const token = bearerToken(req);
  if (!token) return json({ config, authenticated: false });

  try {
    const user = await verifyUser(token);
    if (!user) return json({ config, authenticated: false, error: "session_invalide" }, 401);

    const row = await readOwnSubscription(user, token);
    const status = row?.status ?? "none";
    return json({
      config,
      authenticated: true,
      subscription: {
        plan: row?.plan ?? null,
        interval: row?.billing_interval ?? null,
        status,
        active: ENTITLED_STATUSES.has(status),
        cancelAtPeriodEnd: row?.cancel_at_period_end ?? false,
        currentPeriodEnd: row?.current_period_end ?? null,
        hasCustomer: Boolean(row?.stripe_customer_id),
      },
    });
  } catch (error) {
    const res = failure(error, "statut");
    const body = (await res.json()) as Record<string, unknown>;
    return json({ config, authenticated: true, ...body }, res.status);
  }
};

export const config: Config = {
  path: "/api/billing/status",
  method: "GET",
};
