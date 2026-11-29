import {
  baseUrl, callbackUrl, env, nonce, reply, requireShopPilotUser, signedState, SHOPIFY_SCOPES,
} from "./shopify-common.mjs";

export default async function handler(event) {
  if (event.httpMethod !== "POST") return reply(405, { error: "Méthode non autorisée." });
  try {
    const user = await requireShopPilotUser(event);
    const input = JSON.parse(event.body || "{}");
    const shop = String(input.shop || "").trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(shop)) {
      return reply(400, { error: "Saisissez le domaine de boutique en .myshopify.com." });
    }

    const state = nonce();
    const cookie = signedState({ state, userId: user.id, shop, createdAt: Date.now() });
    const authorize = new URL(`https://${shop}/admin/oauth/authorize`);
    authorize.search = new URLSearchParams({
      client_id: env("SHOPIFY_API_KEY"),
      scope: SHOPIFY_SCOPES,
      redirect_uri: callbackUrl(),
      state,
    }).toString();

    return reply(200, { authorizationUrl: authorize.toString() }, {
      "set-cookie": `shoppilot_shopify_state=${encodeURIComponent(cookie)}; HttpOnly; Secure; SameSite=Lax; Path=/.netlify/functions/shopify-auth-callback; Max-Age=600`,
      "cache-control": "no-store",
    });
  } catch (error) {
    return reply(400, { error: error.message || "Connexion impossible." });
  }
}

export const config = { path: "/.netlify/functions/shopify-auth-start" };
