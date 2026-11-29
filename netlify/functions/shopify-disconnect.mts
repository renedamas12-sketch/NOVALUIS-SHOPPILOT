// Déconnecte ce navigateur de Shopify. Si plus aucune session n'utilise la
// boutique, le jeton chiffré est également supprimé du serveur.
import type { Config, Context } from "@netlify/functions";
import { clearSecureCookie } from "../../lib/cookies.js";
import { SESSION_COOKIE, deleteSession, deleteShopIfNoSessions, isSameOrigin, json } from "../../lib/shopify.js";

export default async (req: Request, context: Context) => {
  if (!isSameOrigin(req)) return json({ error: "Origine non autorisée" }, 403);
  try {
    const shop = await deleteSession(context.cookies.get(SESSION_COOKIE));
    if (shop) await deleteShopIfNoSessions(shop);
    clearSecureCookie(context, SESSION_COOKIE);
    return json({ connected: false });
  } catch {
    console.error("Shopify : déconnexion impossible");
    return json({ error: "Déconnexion impossible" }, 500);
  }
};

export const config: Config = {
  path: "/api/shopify/disconnect",
  method: "POST",
};
