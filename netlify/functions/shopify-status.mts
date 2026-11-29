// État de la connexion Shopify pour ce navigateur (aucun secret renvoyé).
import type { Config, Context } from "@netlify/functions";
import { clearSecureCookie } from "../../lib/cookies.js";
import {
  SESSION_COOKIE,
  ShopifyUnauthorizedError,
  decryptToken,
  deleteShop,
  getConfig,
  getSessionShop,
  json,
  shopifyGraphql,
} from "../../lib/shopify.js";

export default async (_req: Request, context: Context) => {
  try {
    const { apiSecret } = getConfig();
    const session = await getSessionShop(context.cookies.get(SESSION_COOKIE));
    if (!session) {
      if (context.cookies.get(SESSION_COOKIE)) clearSecureCookie(context, SESSION_COOKIE);
      return json({ connected: false });
    }

    const token = decryptToken(session.token, apiSecret);
    if (!token) {
      await deleteShop(session.shop);
      clearSecureCookie(context, SESSION_COOKIE);
      return json({ connected: false });
    }

    let shopName: string | null = null;
    try {
      const data = await shopifyGraphql<{ shop: { name: string } }>(session.shop, token, "{ shop { name } }");
      shopName = data.shop?.name ?? null;
    } catch (error) {
      if (error instanceof ShopifyUnauthorizedError) {
        // Jeton révoqué (application désinstallée) : on oublie la boutique.
        await deleteShop(session.shop);
        clearSecureCookie(context, SESSION_COOKIE);
        return json({ connected: false });
      }
    }

    return json({ connected: true, shop: session.shop, shopName, scope: session.scope });
  } catch {
    console.error("Shopify : lecture du statut impossible");
    return json({ connected: false, error: "Service Shopify indisponible" }, 503);
  }
};

export const config: Config = {
  path: "/api/shopify/status",
  method: "GET",
};
