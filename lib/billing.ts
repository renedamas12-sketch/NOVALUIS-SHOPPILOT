// Outils serveur partagés pour l'abonnement Stripe de ShopPilot (V14).
// Ce module ne s'exécute que dans les fonctions Netlify. Les clés Stripe, le
// secret de webhook, la clé service_role Supabase et les Price IDs sont lus
// uniquement depuis les variables d'environnement Netlify : rien n'est codé en dur,
// rien n'est renvoyé au navigateur ni écrit dans les journaux.
import Stripe from "stripe";

/* ---------- Forfaits ---------- */

export type Plan = "solo" | "pro" | "team";
export type Interval = "month" | "year";

export const PLANS: Plan[] = ["solo", "pro", "team"];
export const INTERVALS: Interval[] = ["month", "year"];

/** Correspondance fixe forfait/périodicité → nom de la variable Netlify du Price ID. */
export const PRICE_ENV: Record<Plan, Record<Interval, string>> = {
  solo: { month: "STRIPE_PRICE_SOLO_MONTHLY", year: "STRIPE_PRICE_SOLO_YEARLY" },
  pro: { month: "STRIPE_PRICE_PRO_MONTHLY", year: "STRIPE_PRICE_PRO_YEARLY" },
  team: { month: "STRIPE_PRICE_TEAM_MONTHLY", year: "STRIPE_PRICE_TEAM_YEARLY" },
};

/** Statuts Stripe qui maintiennent les droits du forfait (past_due = relances de paiement en cours). */
export const ENTITLED_STATUSES = new Set(["active", "trialing", "past_due"]);
/** Statuts pour lesquels un nouveau checkout est refusé : il faut passer par le portail client. */
export const BLOCKING_STATUSES = new Set(["active", "trialing", "past_due", "unpaid", "paused"]);

const PRICE_RE = /^price_[A-Za-z0-9]+$/;

function env(name: string): string | undefined {
  const value = Netlify.env.get(name);
  return value && value.trim() ? value.trim() : undefined;
}

export function getPriceId(plan: Plan, interval: Interval): string | null {
  const value = env(PRICE_ENV[plan][interval]);
  return value && PRICE_RE.test(value) ? value : null;
}

/** Retrouve forfait et périodicité à partir d'un Price ID reçu de Stripe. */
export function planForPrice(priceId: string | null | undefined): { plan: Plan; interval: Interval } | null {
  if (!priceId) return null;
  for (const plan of PLANS) {
    for (const interval of INTERVALS) {
      if (getPriceId(plan, interval) === priceId) return { plan, interval };
    }
  }
  return null;
}

export function isPlan(value: unknown): value is Plan {
  return typeof value === "string" && (PLANS as string[]).includes(value);
}

export function isInterval(value: unknown): value is Interval {
  return typeof value === "string" && (INTERVALS as string[]).includes(value);
}

/* ---------- Configuration ---------- */

export class BillingConfigError extends Error {}

/**
 * Diagnostic d'exécution : indique seulement si chaque secret est disponible.
 * Ne renvoie que des booléens — jamais la valeur, un préfixe, une longueur ou un extrait.
 */
export function secretsPresence() {
  return {
    STRIPE_SECRET_KEY: env("STRIPE_SECRET_KEY") !== undefined,
    STRIPE_WEBHOOK_SECRET: env("STRIPE_WEBHOOK_SECRET") !== undefined,
    SUPABASE_SERVICE_ROLE_KEY: env("SUPABASE_SERVICE_ROLE_KEY") !== undefined,
  };
}

/** État de la configuration, sous forme de booléens uniquement (aucune valeur exposée). */
export function configSummary() {
  const prices = Object.fromEntries(
    PLANS.map((plan) => [plan, Object.fromEntries(INTERVALS.map((i) => [i, Boolean(getPriceId(plan, i))]))]),
  ) as Record<Plan, Record<Interval, boolean>>;
  const present = secretsPresence();
  const stripe = present.STRIPE_SECRET_KEY;
  const webhook = present.STRIPE_WEBHOOK_SECRET;
  const database = present.SUPABASE_SERVICE_ROLE_KEY;
  const allPrices = PLANS.every((p) => INTERVALS.every((i) => prices[p][i]));
  return {
    configured: stripe && webhook && database && allPrices,
    // Sans webhook, un paiement ne pourrait pas activer le forfait : checkout refusé.
    checkout: stripe && webhook && database,
    portal: stripe && database,
    prices,
  };
}

export function getStripe(): Stripe {
  const key = env("STRIPE_SECRET_KEY");
  if (!key) throw new BillingConfigError("STRIPE_SECRET_KEY manquante");
  return new Stripe(key, { maxNetworkRetries: 2, timeout: 15000, appInfo: { name: "ShopPilot" } });
}

export function getWebhookSecret(): string {
  const secret = env("STRIPE_WEBHOOK_SECRET");
  if (!secret) throw new BillingConfigError("STRIPE_WEBHOOK_SECRET manquante");
  return secret;
}

// Valeurs publiques du projet Supabase (déjà présentes dans index.html et employes.html).
// Elles peuvent être remplacées par SUPABASE_URL / SUPABASE_PUBLISHABLE_KEY.
const DEFAULT_SUPABASE_URL = "https://nquqlrdqiibcvflmzoiv.supabase.co";
const DEFAULT_SUPABASE_PUBLISHABLE_KEY = "sb_publishable_ovlXOGeQ5Umej6DwRPT7mQ_qeklV1nb";

function supabaseUrl(): string {
  return new URL(env("SUPABASE_URL") || DEFAULT_SUPABASE_URL).origin;
}

function publishableKey(): string {
  return env("SUPABASE_PUBLISHABLE_KEY") || DEFAULT_SUPABASE_PUBLISHABLE_KEY;
}

function serviceRoleKey(): string {
  const key = env("SUPABASE_SERVICE_ROLE_KEY");
  if (!key) throw new BillingConfigError("SUPABASE_SERVICE_ROLE_KEY manquante");
  return key;
}

/* ---------- Authentification Supabase (vérifiée côté serveur) ---------- */

export type AuthUser = { id: string; email: string };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function bearerToken(req: Request): string | null {
  const header = req.headers.get("authorization") || "";
  const match = /^Bearer\s+([A-Za-z0-9._~+/=-]{20,4096})$/.exec(header.trim());
  return match ? match[1] : null;
}

/**
 * Vérifie le jeton d'accès Supabase auprès du service Auth du projet :
 * signature, expiration et révocation de session sont contrôlées par Supabase.
 */
export async function verifyUser(token: string | null): Promise<AuthUser | null> {
  if (!token) return null;
  const res = await fetch(`${supabaseUrl()}/auth/v1/user`, {
    headers: { apikey: publishableKey(), Authorization: `Bearer ${token}` },
  });
  if (res.status === 401 || res.status === 403) return null;
  if (!res.ok) throw new Error(`Supabase Auth a répondu ${res.status}`);
  const user = (await res.json()) as { id?: string; email?: string; email_confirmed_at?: string | null };
  if (!user.id || !UUID_RE.test(user.id) || !user.email) return null;
  if (!user.email_confirmed_at) return null;
  return { id: user.id, email: user.email.toLowerCase() };
}

/* ---------- Accès base Supabase ---------- */

export class BillingDatabaseError extends Error {
  constructor(message: string, readonly code?: string) {
    super(message);
  }
}

async function postgrest<T>(path: string, init: RequestInit, auth: { key: string; bearer: string }): Promise<T> {
  const res = await fetch(`${supabaseUrl()}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: auth.key,
      Authorization: `Bearer ${auth.bearer}`,
      "Content-Type": "application/json",
      Accept: "application/json",
      ...(init.headers || {}),
    },
  });
  const text = await res.text();
  if (!res.ok) {
    let code: string | undefined;
    try {
      code = (JSON.parse(text) as { code?: string }).code;
    } catch {
      /* corps non JSON */
    }
    throw new BillingDatabaseError(`Supabase a répondu ${res.status}`, code);
  }
  return (text ? JSON.parse(text) : null) as T;
}

/** Appel réservé au serveur avec la clé service_role (jamais exposée au navigateur). */
function asService<T>(path: string, init: RequestInit) {
  const key = serviceRoleKey();
  return postgrest<T>(path, init, { key, bearer: key });
}

/** Appel au nom de l'utilisateur : les règles RLS (propriétaire seulement) s'appliquent. */
function asUser<T>(path: string, token: string, init: RequestInit = {}) {
  return postgrest<T>(path, init, { key: publishableKey(), bearer: token });
}

export type SubscriptionRow = {
  user_id: string;
  stripe_customer_id: string | null;
  stripe_subscription_id: string | null;
  plan: Plan | null;
  billing_interval: Interval | null;
  status: string;
  cancel_at_period_end: boolean;
  current_period_end: string | null;
  updated_at: string;
};

const ROW_FIELDS =
  "user_id,stripe_customer_id,stripe_subscription_id,plan,billing_interval,status,cancel_at_period_end,current_period_end,updated_at";

/** Abonnement du propriétaire connecté, lu sous RLS avec son propre jeton. */
export async function readOwnSubscription(user: AuthUser, token: string): Promise<SubscriptionRow | null> {
  const rows = await asUser<SubscriptionRow[]>(
    `billing_subscriptions?select=${ROW_FIELDS}&user_id=eq.${user.id}&limit=1`,
    token,
  );
  return rows[0] ?? null;
}

export async function findUserByCustomer(customerId: string): Promise<string | null> {
  const rows = await asService<{ user_id: string }[]>(
    `billing_subscriptions?select=user_id&stripe_customer_id=eq.${encodeURIComponent(customerId)}&limit=1`,
    { method: "GET" },
  );
  return rows[0]?.user_id ?? null;
}

export async function linkCustomer(userId: string, customerId: string): Promise<string> {
  return asService<string>("rpc/billing_link_customer", {
    method: "POST",
    body: JSON.stringify({ p_user_id: userId, p_customer_id: customerId }),
  });
}

export async function applySubscription(input: {
  userId: string;
  customerId: string | null;
  subscriptionId: string;
  plan: Plan | null;
  interval: Interval | null;
  status: string;
  priceId: string | null;
  cancelAtPeriodEnd: boolean;
  currentPeriodEnd: Date | null;
}) {
  await asService<null>("rpc/billing_apply_subscription", {
    method: "POST",
    body: JSON.stringify({
      p_user_id: input.userId,
      p_customer_id: input.customerId,
      p_subscription_id: input.subscriptionId,
      p_plan: input.plan,
      p_interval: input.interval,
      p_status: input.status,
      p_price_id: input.priceId,
      p_cancel_at_period_end: input.cancelAtPeriodEnd,
      p_current_period_end: input.currentPeriodEnd ? input.currentPeriodEnd.toISOString() : null,
    }),
  });
}

/* ---------- Essai gratuit ---------- */

/** Durée de l'essai gratuit offert aux nouveaux clients (carte demandée au checkout). */
export const TRIAL_DAYS = 14;

/**
 * Un compte n'a droit à l'essai que s'il n'a JAMAIS eu d'abonnement Stripe :
 *  1. aucune trace dans billing_subscriptions (ni ID d'abonnement, ni statut autre que « none ») ;
 *  2. aucun abonnement, quel que soit son statut, chez Stripe pour son client ;
 *  3. aucun abonnement chez Stripe pour un autre client portant la même adresse e-mail
 *     (empêche un second essai en recréant un compte avec le même e-mail).
 * Un checkout abandonné ne crée pas d'abonnement : l'essai reste donc disponible.
 * En cas de doute (erreur Stripe), la réponse est « non éligible » (sécurité par défaut).
 */
export async function isTrialEligible(stripe: Stripe, user: AuthUser, row: SubscriptionRow | null): Promise<boolean> {
  if (row?.stripe_subscription_id) return false;
  if (row && row.status && row.status !== "none") return false;
  const customers = new Set<string>();
  if (row?.stripe_customer_id) customers.add(row.stripe_customer_id);
  const sameEmail = await stripe.customers.list({ email: user.email, limit: 10 });
  for (const c of sameEmail.data) customers.add(c.id);
  for (const customer of customers) {
    const subs = await stripe.subscriptions.list({ customer, status: "all", limit: 1 });
    if (subs.data.length > 0) return false;
  }
  return true;
}

/** Variante « échec = non éligible », utilisée pour l'affichage. */
export async function trialEligibleSafe(user: AuthUser, row: SubscriptionRow | null): Promise<boolean> {
  if (!configSummary().checkout) return false;
  try {
    return await isTrialEligible(getStripe(), user, row);
  } catch {
    console.warn("Facturation : éligibilité à l'essai non vérifiable, essai masqué");
    return false;
  }
}

export function isUserId(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

/* ---------- Réponses ---------- */

export const noStoreHeaders = {
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
};

export function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: noStoreHeaders });
}

/** Protection CSRF : les actions de paiement doivent venir de ShopPilot lui-même. */
export function isSameOrigin(req: Request): boolean {
  const origin = req.headers.get("origin");
  return Boolean(origin) && origin === new URL(req.url).origin;
}

export function appOrigin(req: Request): string {
  return new URL(req.url).origin;
}

/** Réponse générique et sûre en cas d'erreur (détails seulement dans les journaux, sans secret). */
export function failure(error: unknown, where: string) {
  if (error instanceof BillingConfigError) {
    console.error(`Facturation (${where}) : configuration incomplète`);
    return json({ error: "configuration_incomplete", message: "Le paiement en ligne n'est pas encore configuré." }, 503);
  }
  if (error instanceof BillingDatabaseError) {
    const missing = error.code === "PGRST202" || error.code === "PGRST205" || error.code === "42P01";
    console.error(`Facturation (${where}) : erreur base`, error.code || error.message);
    return json(
      missing
        ? { error: "migration_missing", message: "La migration Supabase V14 n'est pas encore appliquée." }
        : { error: "database_error", message: "Service d'abonnement momentanément indisponible." },
      503,
    );
  }
  if (error instanceof Stripe.errors.StripeError) {
    console.error(`Facturation (${where}) : erreur Stripe`, error.type, error.code || "");
    return json({ error: "stripe_error", message: "Stripe n'a pas pu traiter la demande. Réessayez." }, 502);
  }
  console.error(`Facturation (${where}) : erreur interne`);
  return json({ error: "internal_error", message: "Erreur interne. Réessayez." }, 500);
}
