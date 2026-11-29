// Liste les produits de la boutique connectée via l'Admin API (côté serveur).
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

type ProductsData = {
  products: {
    nodes: {
      id: string;
      title: string;
      status: string;
      totalInventory: number | null;
      priceRangeV2: { minVariantPrice: { amount: string; currencyCode: string } };
    }[];
  };
};

const QUERY = `query ShopPilotProducts {
  products(first: 50, sortKey: TITLE) {
    nodes {
      id
      title
      status
      totalInventory
      priceRangeV2 { minVariantPrice { amount currencyCode } }
    }
  }
}`;

export default async (_req: Request, context: Context) => {
  try {
    const { apiSecret } = getConfig();
    const session = await getSessionShop(context.cookies.get(SESSION_COOKIE));
    if (!session) return json({ error: "Non connecté à Shopify" }, 401);

    const token = decryptToken(session.token, apiSecret);
    if (!token) return json({ error: "Reconnectez votre boutique Shopify" }, 401);

    const data = await shopifyGraphql<ProductsData>(session.shop, token, QUERY);
    const products = data.products.nodes.map((p) => ({
      id: p.id,
      titre: p.title,
      statut: p.status,
      stock: p.totalInventory ?? 0,
      prix: Number(p.priceRangeV2?.minVariantPrice?.amount ?? 0),
      devise: p.priceRangeV2?.minVariantPrice?.currencyCode ?? "",
    }));
    return json({ shop: session.shop, products });
  } catch (error) {
    if (error instanceof ShopifyUnauthorizedError) {
      const session = await getSessionShop(context.cookies.get(SESSION_COOKIE)).catch(() => null);
      if (session) await deleteShop(session.shop).catch(() => {});
      clearSecureCookie(context, SESSION_COOKIE);
      return json({ error: "Accès Shopify révoqué, reconnectez la boutique" }, 401);
    }
    console.error("Shopify : lecture des produits impossible");
    return json({ error: "Impossible de lire les produits Shopify" }, 502);
  }
};

export const config: Config = {
  path: "/api/shopify/products",
  method: "GET",
};
