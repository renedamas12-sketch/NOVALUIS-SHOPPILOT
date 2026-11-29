// Démarre la connexion OAuth Shopify.
// GET /api/shopify/auth?shop=ma-boutique.myshopify.com
// Sert aussi d'« URL de l'application » : si Shopify fournit une signature (hmac),
// elle est vérifiée avant de continuer.
import type { Config, Context } from "@netlify/functions";
import { setSecureCookie } from "../../lib/cookies.js";
import {
  SESSION_COOKIE,
  STATE_COOKIE,
  STATE_TTL_SECONDS,
  ShopifyConfigError,
  createState,
  getConfig,
  getRedirectUri,
  getSessionShop,
  isFreshTimestamp,
  normalizeShop,
  redirect,
  verifyQueryHmac,
} from "../../lib/shopify.js";

export default async (req: Request, context: Context) => {
  const url = new URL(req.url);
  try {
    const { apiKey, apiSecret, scopes } = getConfig();

    const shop = normalizeShop(url.searchParams.get("shop"));
    if (!shop) return redirect("/?shopify=erreur&raison=boutique_invalide");

    if (url.searchParams.has("hmac")) {
      if (!verifyQueryHmac(url, apiSecret) || !isFreshTimestamp(url.searchParams.get("timestamp"))) {
        return redirect("/?shopify=erreur&raison=signature_invalide");
      }
      // Lancement depuis l'admin Shopify alors qu'une session valide existe déjà.
      const existing = await getSessionShop(context.cookies.get(SESSION_COOKIE));
      if (existing && existing.shop === shop) return redirect("/?shopify=connecte");
    }

    const { nonce, cookieValue } = createState(shop, apiSecret);
    setSecureCookie(context, STATE_COOKIE, cookieValue, STATE_TTL_SECONDS);

    const authorize = new URL(`https://${shop}/admin/oauth/authorize`);
    authorize.searchParams.set("client_id", apiKey);
    authorize.searchParams.set("scope", scopes);
    authorize.searchParams.set("redirect_uri", getRedirectUri(req));
    authorize.searchParams.set("state", nonce);
    return redirect(authorize.toString(), 302);
  } catch (error) {
    console.error(
      "Shopify OAuth : démarrage impossible",
      error instanceof ShopifyConfigError ? "configuration manquante" : "erreur interne",
    );
    return redirect("/?shopify=erreur&raison=configuration");
  }
};

export const config: Config = {
  path: "/api/shopify/auth",
  method: "GET",
};
