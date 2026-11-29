import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const SHOPIFY_API_VERSION = "2026-10";
export const SHOPIFY_SCOPES = "read_products,write_products,read_inventory,write_inventory,read_locations";

export function reply(statusCode, body, headers = {}) {
  return {
    statusCode,
    headers: { "content-type": "application/json; charset=utf-8", ...headers },
    body: JSON.stringify(body),
  };
}

export function env(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Variable Netlify manquante : ${name}`);
  return value;
}

export function formBody(values) {
  return new URLSearchParams(Object.entries(values).map(([key, value]) => [key, String(value)])).toString();
}

export function baseUrl() {
  return env("SHOPIFY_APP_URL").replace(/\/$/, "");
}

export function callbackUrl() {
  return `${baseUrl()}/.netlify/functions/shopify-auth-callback`;
}

export async function requireShopPilotUser(event) {
  const auth = event.headers?.authorization || event.headers?.Authorization || "";
  const token = auth.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) throw new Error("Connectez-vous à ShopPilot avant de continuer.");

  const response = await fetch(`${env("SUPABASE_URL")}/auth/v1/user`, {
    headers: { apikey: env("SUPABASE_ANON_KEY"), authorization: `Bearer ${token}` },
  });
  if (!response.ok) throw new Error("La session ShopPilot a expiré. Reconnectez-vous.");
  const user = await response.json();
  if (!user?.id) throw new Error("Session ShopPilot invalide.");
  return user;
}

export async function supabaseRest(path, options = {}) {
  const response = await fetch(`${env("SUPABASE_URL")}/rest/v1/${path}`, {
    ...options,
    headers: {
      apikey: env("SUPABASE_SERVICE_ROLE_KEY"),
      authorization: `Bearer ${env("SUPABASE_SERVICE_ROLE_KEY")}`,
      "content-type": "application/json",
      ...(options.headers || {}),
    },
  });
  const text = await response.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!response.ok) throw new Error(data?.message || data?.hint || "Erreur de stockage Supabase.");
  return data;
}

export async function getConnection(userId) {
  const rows = await supabaseRest(
    `shopify_connections?user_id=eq.${encodeURIComponent(userId)}&select=*`,
  );
  return rows?.[0] || null;
}

export async function saveConnection(connection) {
  return supabaseRest("shopify_connections?on_conflict=user_id", {
    method: "POST",
    headers: { prefer: "resolution=merge-duplicates,return=representation" },
    body: JSON.stringify(connection),
  });
}

export function signedState(payload) {
  const encoded = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signature = createHmac("sha256", env("SHOPIFY_API_SECRET")).update(encoded).digest("hex");
  return `${encoded}.${signature}`;
}

export function verifySignedState(value) {
  const [encoded, signature] = String(value || "").split(".");
  if (!encoded || !signature) return null;
  const expected = createHmac("sha256", env("SHOPIFY_API_SECRET")).update(encoded).digest();
  let provided;
  try { provided = Buffer.from(signature, "hex"); } catch { return null; }
  if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) return null;
  try { return JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")); }
  catch { return null; }
}

export function verifyShopifyHmac(url) {
  const params = new URL(url).searchParams;
  const received = params.get("hmac");
  if (!received || !/^[0-9a-f]{64}$/i.test(received)) return false;
  params.delete("hmac");
  params.delete("signature");
  params.sort();
  const message = params.toString();
  const expected = createHmac("sha256", env("SHOPIFY_API_SECRET")).update(message).digest();
  const actual = Buffer.from(received, "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function nonce() {
  return randomBytes(32).toString("hex");
}

export function cookieValue(event, name) {
  const header = event.headers?.cookie || event.headers?.Cookie || "";
  const item = header.split(";").map(x => x.trim()).find(x => x.startsWith(`${name}=`));
  return item ? decodeURIComponent(item.slice(name.length + 1)) : "";
}

export async function refreshConnection(connection) {
  const soon = Date.now() + 5 * 60 * 1000;
  if (Date.parse(connection.expires_at) > soon) return connection;
  if (!connection.refresh_token || Date.parse(connection.refresh_token_expires_at) <= Date.now()) {
    throw new Error("La connexion Shopify a expiré. Reconnectez la boutique depuis ShopPilot.");
  }

  const response = await fetch(`https://${connection.shop_domain}/admin/oauth/access_token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
    body: formBody({
      client_id: env("SHOPIFY_API_KEY"),
      client_secret: env("SHOPIFY_API_SECRET"),
      grant_type: "refresh_token",
      refresh_token: connection.refresh_token,
    }),
  });
  const data = await response.json();
  if (!response.ok || !data.access_token) throw new Error("Impossible de renouveler la connexion Shopify.");
  const updated = {
    ...connection,
    access_token: data.access_token,
    refresh_token: data.refresh_token || connection.refresh_token,
    expires_at: new Date(Date.now() + Number(data.expires_in || 0) * 1000).toISOString(),
    refresh_token_expires_at: new Date(Date.now() + Number(data.refresh_token_expires_in || 0) * 1000).toISOString(),
    scopes: data.scope ? data.scope.split(",") : connection.scopes,
    updated_at: new Date().toISOString(),
  };
  await saveConnection(updated);
  return updated;
}

export async function shopifyGraphql(connection, query, variables = {}) {
  const response = await fetch(`https://${connection.shop_domain}/admin/api/${SHOPIFY_API_VERSION}/graphql.json`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-shopify-access-token": connection.access_token,
    },
    body: JSON.stringify({ query, variables }),
  });
  const result = await response.json();
  if (!response.ok || result.errors?.length) {
    throw new Error(result.errors?.[0]?.message || "Erreur de l’API Shopify.");
  }
  return result.data;
}
