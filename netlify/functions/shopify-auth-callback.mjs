import {
  baseUrl, cookieValue, env, formBody, saveConnection, verifyShopifyHmac, verifySignedState,
} from "./shopify-common.mjs";

export default async function handler(event) {
  const clearCookie = "shoppilot_shopify_state=; HttpOnly; Secure; SameSite=Lax; Path=/.netlify/functions/shopify-auth-callback; Max-Age=0";
  try {
    const url = new URL(event.rawUrl || `https://${event.headers?.host}${event.path}?${event.rawQuery || ""}`);
    const cookie = cookieValue(event, "shoppilot_shopify_state");
    const stateData = verifySignedState(cookie);
    if (!stateData || Date.now() - Number(stateData.createdAt) > 10 * 60 * 1000) {
      throw new Error("La demande de connexion a expiré. Recommencez depuis ShopPilot.");
    }
    if (url.searchParams.get("state") !== stateData.state || url.searchParams.get("shop") !== stateData.shop) {
      throw new Error("Vérification Shopify échouée. Recommencez la connexion.");
    }
    if (!verifyShopifyHmac(url)) throw new Error("Signature Shopify invalide.");

    const code = url.searchParams.get("code");
    if (!code) throw new Error("Shopify n’a pas renvoyé de code d’autorisation.");
    const response = await fetch(`https://${stateData.shop}/admin/oauth/access_token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
      body: formBody({
        client_id: env("SHOPIFY_API_KEY"),
        client_secret: env("SHOPIFY_API_SECRET"),
        code,
        expiring: 1,
      }),
    });
    const token = await response.json();
    if (!response.ok || !token.access_token || !token.refresh_token) {
      throw new Error("Shopify n’a pas fourni de jeton valide. Vérifiez les paramètres de l’application.");
    }

    await saveConnection({
      user_id: stateData.userId,
      shop_domain: stateData.shop,
      access_token: token.access_token,
      refresh_token: token.refresh_token,
      expires_at: new Date(Date.now() + Number(token.expires_in) * 1000).toISOString(),
      refresh_token_expires_at: new Date(Date.now() + Number(token.refresh_token_expires_in) * 1000).toISOString(),
      scopes: token.scope ? token.scope.split(",") : [],
      location_id: null,
      updated_at: new Date().toISOString(),
    });

    return {
      statusCode: 302,
      headers: { location: `${baseUrl()}/shopify-sync.html?connected=1`, "set-cookie": clearCookie, "cache-control": "no-store" },
      body: "",
    };
  } catch (error) {
    return {
      statusCode: 302,
      headers: { location: `${baseUrl()}/shopify-sync.html?error=${encodeURIComponent(error.message || "Connexion Shopify impossible")}`, "set-cookie": clearCookie, "cache-control": "no-store" },
      body: "",
    };
  }
}

export const config = { path: "/.netlify/functions/shopify-auth-callback" };
