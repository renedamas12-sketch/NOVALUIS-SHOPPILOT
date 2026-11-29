// Webhooks Shopify (désinstallation + webhooks de conformité RGPD obligatoires).
// La signature X-Shopify-Hmac-Sha256 est vérifiée sur le corps brut.
import type { Config } from "@netlify/functions";
import { deleteShop, getConfig, normalizeShop, verifyWebhookHmac } from "../../lib/shopify.js";

export default async (req: Request) => {
  let secret: string;
  try {
    secret = getConfig().apiSecret;
  } catch {
    return new Response(null, { status: 500 });
  }

  const rawBody = await req.text();
  if (!verifyWebhookHmac(rawBody, req.headers.get("x-shopify-hmac-sha256"), secret)) {
    return new Response("Signature invalide", { status: 401 });
  }

  const topic = (req.headers.get("x-shopify-topic") || "").toLowerCase();
  const shop = normalizeShop(req.headers.get("x-shopify-shop-domain"));

  try {
    switch (topic) {
      case "app/uninstalled":
      case "shop/redact":
        // Suppression du jeton et des sessions de la boutique.
        if (shop) await deleteShop(shop);
        break;
      case "customers/data_request":
      case "customers/redact":
        // ShopPilot ne stocke aucune donnée client Shopify côté serveur.
        break;
      default:
        break;
    }
  } catch {
    console.error("Shopify webhook : traitement impossible pour", topic || "sujet inconnu");
    return new Response(null, { status: 500 });
  }
  return new Response(null, { status: 200 });
};

export const config: Config = {
  path: "/api/shopify/webhooks",
  method: "POST",
};
