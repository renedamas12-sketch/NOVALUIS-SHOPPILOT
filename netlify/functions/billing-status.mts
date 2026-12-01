// Statut de l'abonnement du propriétaire connecté et état de la configuration.
// GET /api/billing/status  (Authorization: Bearer <jeton Supabase> facultatif)
// Ne renvoie que des booléens de configuration : aucune clé ni Price ID.
// `runtimeSecrets` indique seulement si STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET et
// SUPABASE_SERVICE_ROLE_KEY sont disponibles à l'exécution (true/false).
import type { Config } from "@netlify/functions";
import {
  ENTITLED_STATUSES,
  bearerToken,
  configSummary,
  failure,
  json,
  readOwnSubscription,
  TRIAL_DAYS,
  secretsPresence,
  trialEligibleSafe,
  verifyUser,
} from "../../lib/billing.js";

export default async (req: Request) => {
  const config = configSummary();
  // Diagnostic : trois booléens de présence uniquement, aucune valeur ni préfixe.
  const runtimeSecrets = secretsPresence();
  const token = bearerToken(req);
  if (!token) return json({ config, runtimeSecrets, authenticated: false });

  try {
    const user = await verifyUser(token);
    if (!user) return json({ config, runtimeSecrets, authenticated: false, error: "session_invalide" }, 401);

    const row = await readOwnSubscription(user, token);
    const status = row?.status ?? "none";
    // Éligibilité à l'essai calculée côté serveur : l'offre n'est affichée que si true.
    const trialEligible = ENTITLED_STATUSES.has(status) ? false : await trialEligibleSafe(user, row);
    return json({
      trial: { eligible: trialEligible, days: TRIAL_DAYS },
      config,
      runtimeSecrets,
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
    return json({ config, runtimeSecrets, authenticated: true, ...body }, res.status);
  }
};

export const config: Config = {
  path: "/api/billing/status",
  method: "GET",
};
