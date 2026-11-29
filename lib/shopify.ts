// Outils serveur partagés pour la connexion Shopify de ShopPilot.
// Ce module ne s'exécute que dans les fonctions Netlify : aucune valeur secrète
// n'est envoyée au navigateur, écrite dans les journaux ou renvoyée dans une réponse.
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  hkdfSync,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { and, eq, gt, lt } from "drizzle-orm";
import { db } from "../db/index.js";
import { shopifySessions, shopifyShops } from "../db/schema.js";

export const STATE_COOKIE = "__Host-shoppilot_shopify_state";
export const SESSION_COOKIE = "__Host-shoppilot_shopify_session";
export const STATE_TTL_SECONDS = 10 * 60;
export const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60;
const HMAC_TIMESTAMP_TOLERANCE_SECONDS = 5 * 60;

export const DEFAULT_SCOPES = "read_products";
export const DEFAULT_API_VERSION = "2026-07";

export class ShopifyConfigError extends Error {}

/* ---------- Configuration ---------- */

export function getConfig() {
  const apiKey = Netlify.env.get("SHOPIFY_API_KEY");
  const apiSecret = Netlify.env.get("SHOPIFY_API_SECRET");
  if (!apiKey || !apiSecret) {
    throw new ShopifyConfigError("Configuration Shopify incomplète");
  }
  const scopes = (Netlify.env.get("SHOPIFY_SCOPES") || DEFAULT_SCOPES)
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .join(",");
  const apiVersion = Netlify.env.get("SHOPIFY_API_VERSION") || DEFAULT_API_VERSION;
  return { apiKey, apiSecret, scopes, apiVersion };
}

/** URL publique de l'application (override possible via SHOPIFY_APP_URL). */
export function getAppOrigin(req: Request): string {
  const override = Netlify.env.get("SHOPIFY_APP_URL");
  if (override) return new URL(override).origin;
  return new URL(req.url).origin;
}

export function getRedirectUri(req: Request): string {
  return getAppOrigin(req) + "/api/shopify/callback";
}

/* ---------- Validation ---------- */

const SHOP_RE = /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/;

/** Retourne le domaine *.myshopify.com normalisé, ou null s'il est invalide. */
export function normalizeShop(input: string | null | undefined): string | null {
  if (!input) return null;
  const shop = String(input).trim().toLowerCase();
  if (shop.length > 255 || !SHOP_RE.test(shop)) return null;
  return shop;
}

function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a, "utf8");
  const bb = Buffer.from(b, "utf8");
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}

/**
 * Vérifie la signature HMAC-SHA256 que Shopify ajoute aux redirections
 * (installation, lancement depuis l'admin et retour OAuth).
 */
export function verifyQueryHmac(url: URL, secret: string): boolean {
  const params = url.searchParams;
  const received = params.get("hmac");
  if (!received || !/^[a-f0-9]{64}$/i.test(received)) return false;

  const entries: [string, string][] = [];
  const seen = new Set<string>();
  for (const [key, value] of params) {
    if (key === "hmac" || key === "signature") continue;
    if (seen.has(key)) return false; // paramètres dupliqués refusés
    seen.add(key);
    entries.push([key, value]);
  }
  entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

  // Forme canonique de Shopify (clé=valeur triées, encodage application/x-www-form-urlencoded)
  // et forme brute documentée ; les deux exigent le secret de l'application.
  const encoded = new URLSearchParams(entries).toString();
  const raw = entries.map(([k, v]) => `${k}=${v}`).join("&");
  const expected = (msg: string) => createHmac("sha256", secret).update(msg, "utf8").digest("hex");

  const r = received.toLowerCase();
  const okEncoded = safeEqual(expected(encoded), r);
  const okRaw = safeEqual(expected(raw), r);
  return okEncoded || okRaw;
}

/** Contrôle que l'horodatage signé par Shopify est récent (anti-rejeu). */
export function isFreshTimestamp(value: string | null): boolean {
  const ts = Number(value);
  if (!Number.isFinite(ts)) return false;
  return Math.abs(Date.now() / 1000 - ts) <= HMAC_TIMESTAMP_TOLERANCE_SECONDS;
}

/** Vérifie l'en-tête X-Shopify-Hmac-Sha256 d'un webhook sur le corps brut. */
export function verifyWebhookHmac(rawBody: string, header: string | null, secret: string): boolean {
  if (!header) return false;
  const expected = createHmac("sha256", secret).update(rawBody, "utf8").digest("base64");
  return safeEqual(expected, header.trim());
}

/* ---------- Clés dérivées ---------- */

function deriveKey(secret: string, purpose: string): Buffer {
  return Buffer.from(hkdfSync("sha256", secret, "shoppilot-v11", purpose, 32));
}

/* ---------- État OAuth (cookie signé, HttpOnly) ---------- */

export function createState(shop: string, secret: string) {
  const nonce = randomBytes(32).toString("base64url");
  const exp = Math.floor(Date.now() / 1000) + STATE_TTL_SECONDS;
  const payload = `${nonce}.${shop}.${exp}`;
  const sig = createHmac("sha256", deriveKey(secret, "oauth-state")).update(payload).digest("base64url");
  return { nonce, cookieValue: `${payload}.${sig}` };
}

export function verifyState(
  cookieValue: string | undefined,
  stateParam: string | null,
  shop: string,
  secret: string,
): boolean {
  if (!cookieValue || !stateParam) return false;
  const parts = cookieValue.split(".");
  // nonce . shop (contient des points) . exp . sig
  if (parts.length < 4) return false;
  const sig = parts.pop()!;
  const exp = Number(parts.pop());
  const nonce = parts.shift()!;
  const cookieShop = parts.join(".");
  const payload = `${nonce}.${cookieShop}.${exp}`;
  const expectedSig = createHmac("sha256", deriveKey(secret, "oauth-state")).update(payload).digest("base64url");
  if (!safeEqual(expectedSig, sig)) return false;
  if (!Number.isFinite(exp) || exp < Date.now() / 1000) return false;
  if (!safeEqual(nonce, stateParam)) return false;
  if (cookieShop !== shop) return false;
  return true;
}

/* ---------- Chiffrement du jeton (AES-256-GCM) ---------- */

export function encryptToken(token: string, secret: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", deriveKey(secret, "access-token"), iv);
  const ct = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ["v1", iv.toString("base64url"), tag.toString("base64url"), ct.toString("base64url")].join(".");
}

export function decryptToken(value: string, secret: string): string | null {
  try {
    const [version, iv, tag, ct] = value.split(".");
    if (version !== "v1" || !iv || !tag || !ct) return null;
    const decipher = createDecipheriv("aes-256-gcm", deriveKey(secret, "access-token"), Buffer.from(iv, "base64url"));
    decipher.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([decipher.update(Buffer.from(ct, "base64url")), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}

/* ---------- Portées ---------- */

/** Vérifie que Shopify a accordé toutes les portées demandées. */
export function hasRequiredScopes(granted: string, required: string): boolean {
  const g = new Set(granted.split(",").map((s) => s.trim()).filter(Boolean));
  return required
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .every((scope) => {
      if (g.has(scope)) return true;
      // write_x implique read_x
      const m = /^(unauthenticated_)?read_(.+)$/.exec(scope);
      return Boolean(m && g.has(`${m[1] || ""}write_${m[2]}`));
    });
}

/* ---------- Sessions ---------- */

const hashId = (id: string) => createHash("sha256").update(id).digest("hex");

export async function createSession(shop: string): Promise<string> {
  const id = randomBytes(32).toString("base64url");
  const now = new Date();
  await db.delete(shopifySessions).where(lt(shopifySessions.expiresAt, now));
  await db.insert(shopifySessions).values({
    idHash: hashId(id),
    shop,
    expiresAt: new Date(now.getTime() + SESSION_TTL_SECONDS * 1000),
  });
  return id;
}

/** Retourne la boutique liée au cookie de session, si la session est valide. */
export async function getSessionShop(sessionId: string | undefined) {
  if (!sessionId || sessionId.length > 100) return null;
  const rows = await db
    .select({ shop: shopifyShops.shop, scope: shopifyShops.scope, token: shopifyShops.accessTokenEncrypted })
    .from(shopifySessions)
    .innerJoin(shopifyShops, eq(shopifySessions.shop, shopifyShops.shop))
    .where(and(eq(shopifySessions.idHash, hashId(sessionId)), gt(shopifySessions.expiresAt, new Date())))
    .limit(1);
  return rows[0] ?? null;
}

export async function deleteSession(sessionId: string | undefined) {
  if (!sessionId || sessionId.length > 100) return null;
  const [row] = await db
    .delete(shopifySessions)
    .where(eq(shopifySessions.idHash, hashId(sessionId)))
    .returning({ shop: shopifySessions.shop });
  return row?.shop ?? null;
}

export async function deleteShopIfNoSessions(shop: string) {
  const remaining = await db
    .select({ id: shopifySessions.idHash })
    .from(shopifySessions)
    .where(and(eq(shopifySessions.shop, shop), gt(shopifySessions.expiresAt, new Date())))
    .limit(1);
  if (!remaining.length) await db.delete(shopifyShops).where(eq(shopifyShops.shop, shop));
}

export async function deleteShop(shop: string) {
  await db.delete(shopifyShops).where(eq(shopifyShops.shop, shop));
}

export async function saveShopToken(shop: string, accessToken: string, scope: string, secret: string) {
  const encrypted = encryptToken(accessToken, secret);
  const now = new Date();
  await db
    .insert(shopifyShops)
    .values({ shop, accessTokenEncrypted: encrypted, scope, installedAt: now, updatedAt: now })
    .onConflictDoUpdate({
      target: shopifyShops.shop,
      set: { accessTokenEncrypted: encrypted, scope, updatedAt: now },
    });
}

/* ---------- Appels Admin API (serveur uniquement) ---------- */

export class ShopifyUnauthorizedError extends Error {}

export async function shopifyGraphql<T>(
  shop: string,
  accessToken: string,
  query: string,
  variables: Record<string, unknown> = {},
): Promise<T> {
  const { apiVersion } = getConfig();
  const res = await fetch(`https://${shop}/admin/api/${apiVersion}/graphql.json`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      "X-Shopify-Access-Token": accessToken,
    },
    body: JSON.stringify({ query, variables }),
  });
  if (res.status === 401 || res.status === 403) throw new ShopifyUnauthorizedError("Accès Shopify refusé");
  if (!res.ok) throw new Error(`Shopify a répondu ${res.status}`);
  const json = (await res.json()) as { data?: T; errors?: unknown };
  if (json.errors || !json.data) throw new Error("Requête Shopify invalide");
  return json.data;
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

export function redirect(location: string, status = 303) {
  return new Response(null, { status, headers: { ...noStoreHeaders, Location: location } });
}

/** Protection CSRF pour les requêtes qui modifient l'état. */
export function isSameOrigin(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return false;
  return origin === new URL(req.url).origin || origin === getAppOrigin(req);
}
