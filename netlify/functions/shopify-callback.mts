// Retour OAuth Shopify : vérifie la signature HMAC, l'horodatage et l'état OAuth,
// échange le code contre un jeton côté serveur, puis ouvre une session HttpOnly.
// Le jeton Shopify n'est jamais transmis au navigateur.
import type { Config, Context } from "@netlify/functions";
import { clearSecureCookie, setSecureCookie } from "../../lib/cookies.js";
import {
  SESSION_COOKIE,
  SESSION_TTL_SECONDS,
  STATE_COOKIE,
  ShopifyConfigError,
  createSession,
  getConfig,
  hasRequiredScopes,
  isFreshTimestamp,
  normalizeShop,
  redirect,
  saveShopToken,
  verifyQueryHmac,
  verifyState,
} from "../../lib/shopify.js";

const fail = (raison: string) => redirect(`/?shopify=erreur&raison=${raison}`);

export default async (req: Request, context: Context) => {
  const url = new URL(req.url);
  const stateCookie = context.cookies.get(STATE_COOKIE);
  // L'état OAuth est à usage unique.
  clearSecureCookie(context, STATE_COOKIE);

  try {
    const { apiKey, apiSecret, scopes } = getConfig();
    const params = url.searchParams;

    if (params.get("error")) return fail("autorisation_refusee");

    const shop = normalizeShop(params.get("shop"));
    const code = params.get("code");
    if (!shop || !code || !/^[A-Za-z0-9_-]{1,256}$/.test(code)) return fail("requete_invalide");

    // 1. Signature Shopify
    if (!verifyQueryHmac(url, apiSecret)) return fail("signature_invalide");
    // 2. Fraîcheur de la requête
    if (!isFreshTimestamp(params.get("timestamp"))) return fail("requete_expiree");
    // 3. État OAuth (anti-CSRF), lié au navigateur et à la boutique
    if (!verifyState(stateCookie, params.get("state"), shop, apiSecret)) return fail("etat_invalide");

    // 4. Échange du code contre un jeton d'accès hors ligne (serveur à serveur)
    const tokenRes = await fetch(`https://${shop}/admin/oauth/access_token`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ client_id: apiKey, client_secret: apiSecret, code }),
    });
    if (!tokenRes.ok) {
      console.error("Shopify OAuth : échange du code refusé, statut", tokenRes.status);
      return fail("echange_refuse");
    }
    const tokenJson = (await tokenRes.json()) as { access_token?: unknown; scope?: unknown };
    const accessToken = typeof tokenJson.access_token === "string" ? tokenJson.access_token : "";
    const grantedScope = typeof tokenJson.scope === "string" ? tokenJson.scope : "";
    if (!accessToken) return fail("echange_refuse");

    // 5. Portées accordées
    if (!hasRequiredScopes(grantedScope, scopes)) return fail("portees_insuffisantes");

    // 6. Stockage chiffré côté serveur + session navigateur opaque
    await saveShopToken(shop, accessToken, grantedScope, apiSecret);
    const sessionId = await createSession(shop);
    setSecureCookie(context, SESSION_COOKIE, sessionId, SESSION_TTL_SECONDS);

    return redirect("/?shopify=connecte");
  } catch (error) {
    console.error(
      "Shopify OAuth : retour impossible",
      error instanceof ShopifyConfigError ? "configuration manquante" : "erreur interne",
    );
    return fail("erreur_serveur");
  }
};

export const config: Config = {
  path: "/api/shopify/callback",
  method: "GET",
};
