import { randomUUID } from "node:crypto";
import {
  getConnection, refreshConnection, reply, requireShopPilotUser, saveConnection,
  shopifyGraphql, supabaseRest,
} from "./shopify-common.mjs";

const LOCATION_QUERY = `query Locations { locations(first: 100, includeInactive: false) { nodes { id name } } }`;
const PRODUCTS_QUERY = `query Products($after: String) {
  products(first: 100, after: $after) {
    pageInfo { hasNextPage endCursor }
    nodes {
      id title
      variants(first: 100) {
        nodes {
          id title sku price
          inventoryItem {
            id
            inventoryLevels(first: 100) {
              nodes { location { id name } quantities(names: ["available"]) { name quantity } }
            }
          }
        }
      }
    }
  }
}`;

async function allLocations(connection) {
  const data = await shopifyGraphql(connection, LOCATION_QUERY);
  return data.locations.nodes || [];
}

async function allVariants(connection) {
  const out = [];
  let after = null;
  for (let page = 0; page < 10; page++) {
    const data = await shopifyGraphql(connection, PRODUCTS_QUERY, { after });
    for (const product of data.products.nodes || []) {
      for (const variant of product.variants.nodes || []) out.push({ ...variant, product });
    }
    if (!data.products.pageInfo.hasNextPage) break;
    after = data.products.pageInfo.endCursor;
  }
  return out;
}

async function getLocalProducts(userId) {
  const rows = await supabaseRest(
    `shoppilot_donnees?user_id=eq.${encodeURIComponent(userId)}&categorie=eq.produits&select=donnees`,
  );
  return Array.isArray(rows?.[0]?.donnees) ? rows[0].donnees : [];
}

async function saveLocalProducts(userId, products) {
  await supabaseRest("shoppilot_donnees?on_conflict=user_id,categorie", {
    method: "POST",
    headers: { prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify({ user_id: userId, categorie: "produits", donnees: products, updated_at: new Date().toISOString() }),
  });
}

function skuKey(value) { return String(value || "").trim().toLocaleLowerCase("fr-FR"); }

function uniqueMap(items, keyOf) {
  const map = new Map();
  const duplicates = new Set();
  for (const item of items) {
    const key = keyOf(item);
    if (!key) continue;
    if (map.has(key)) duplicates.add(key);
    else map.set(key, item);
  }
  for (const key of duplicates) map.delete(key);
  return { map, duplicates };
}

async function status(connection) {
  const locations = await allLocations(connection);
  return { connected: true, shop: connection.shop_domain, locationId: connection.location_id, locations };
}

async function importFromShopify(userId, connection, variants) {
  if (!connection.location_id) throw new Error("Choisissez d’abord le lieu Shopify à synchroniser.");
  const local = await getLocalProducts(userId);
  const localBySku = uniqueMap(local, item => skuKey(item.sku));
  const shopifyBySku = uniqueMap(variants, item => skuKey(item.sku));
  let imported = 0, updated = 0, skipped = 0;
  const next = [...local];

  for (const [sku, variant] of shopifyBySku.map) {
    if (localBySku.duplicates.has(sku)) { skipped++; continue; }
    const level = (variant.inventoryItem?.inventoryLevels?.nodes || [])
      .find(item => item.location?.id === connection.location_id);
    const available = level?.quantities?.find(item => item.name === "available")?.quantity;
    if (available === undefined || available === null) { skipped++; continue; }
    const old = localBySku.map.get(sku);
    const name = variant.title && variant.title !== "Default Title"
      ? `${variant.product.title} / ${variant.title}` : variant.product.title;
    const values = {
      nom: name,
      prix: Number(variant.price),
      stock: Number(available),
      sku: variant.sku,
      shopifyProductId: variant.product.id,
      shopifyVariantId: variant.id,
      shopifyInventoryItemId: variant.inventoryItem?.id || null,
    };
    if (old) {
      const index = next.findIndex(item => item === old);
      next[index] = { ...old, ...values };
      updated++;
    } else {
      next.push({ id: randomUUID(), ...values });
      imported++;
    }
  }
  skipped += shopifyBySku.duplicates.size + localBySku.duplicates.size;
  await saveLocalProducts(userId, next);
  return { imported, updated, skipped, message: "Import Shopify terminé. Les stocks importés proviennent du lieu sélectionné." };
}

async function exportToShopify(connection, local, variants) {
  if (!connection.location_id) throw new Error("Choisissez d’abord le lieu Shopify à synchroniser.");
  const localBySku = uniqueMap(local, item => skuKey(item.sku));
  const shopifyBySku = uniqueMap(variants, item => skuKey(item.sku));
  const productsToUpdate = new Map();
  const stockChanges = [];
  let skipped = localBySku.duplicates.size + shopifyBySku.duplicates.size;

  for (const [sku, product] of localBySku.map) {
    const variant = shopifyBySku.map.get(sku);
    if (!variant || !Number.isFinite(Number(product.prix)) || !Number.isInteger(Number(product.stock)) || Number(product.stock) < 0) {
      skipped++;
      continue;
    }
    if (!variant.inventoryItem?.id) { skipped++; continue; }
    if (!productsToUpdate.has(variant.product.id)) productsToUpdate.set(variant.product.id, []);
    productsToUpdate.get(variant.product.id).push({ id: variant.id, price: Number(product.prix).toFixed(2) });

    const level = (variant.inventoryItem.inventoryLevels?.nodes || [])
      .find(item => item.location?.id === connection.location_id);
    const available = level?.quantities?.find(item => item.name === "available")?.quantity;
    const current = available === undefined || available === null ? NaN : Number(available);
    if (!Number.isFinite(current)) { skipped++; continue; }
    if (current !== Number(product.stock)) {
      stockChanges.push({ inventoryItemId: variant.inventoryItem.id, current, quantity: Number(product.stock), sku });
    }
  }

  const priceMutation = `mutation UpdateVariants($productId: ID!, $variants: [ProductVariantsBulkInput!]!) {
    productVariantsBulkUpdate(productId: $productId, variants: $variants) {
      userErrors { field message }
    }
  }`;
  let priceGroups = 0;
  for (const [productId, variantsToUpdate] of productsToUpdate) {
    const data = await shopifyGraphql(connection, priceMutation, { productId, variants: variantsToUpdate });
    const errors = data.productVariantsBulkUpdate.userErrors || [];
    if (errors.length) throw new Error(`Shopify a refusé un prix : ${errors[0].message}`);
    priceGroups++;
  }

  const stockMutation = `mutation SetAvailable($input: InventorySetQuantitiesInput!, $idempotencyKey: String!) {
    inventorySetQuantities(input: $input) @idempotent(key: $idempotencyKey) {
      userErrors { field message }
    }
  }`;
  for (const change of stockChanges) {
    const data = await shopifyGraphql(connection, stockMutation, {
      input: {
        name: "available",
        reason: "correction",
        quantities: [{ inventoryItemId: change.inventoryItemId, locationId: connection.location_id,
          quantity: change.quantity, changeFromQuantity: change.current }],
      },
      idempotencyKey: randomUUID(),
    });
    const errors = data.inventorySetQuantities.userErrors || [];
    if (errors.length) throw new Error(`Stock non modifié pour ${change.sku} : ${errors[0].message}`);
  }

  return {
    updatedPriceGroups: priceGroups,
    updatedStocks: stockChanges.length,
    skipped,
    message: "ShopPilot a envoyé les prix et stocks des produits associés par SKU. Les titres restent gérés dans Shopify.",
  };
}

export default async function handler(event) {
  if (event.httpMethod !== "POST") return reply(405, { error: "Méthode non autorisée." });
  try {
    const user = await requireShopPilotUser(event);
    const input = JSON.parse(event.body || "{}");
    let connection = await getConnection(user.id);
    if (!connection) return reply(200, { connected: false });
    connection = await refreshConnection(connection);

    if (input.action === "status") return reply(200, await status(connection));

    if (input.action === "set_location") {
      const locations = await allLocations(connection);
      if (!locations.some(item => item.id === input.locationId)) {
        return reply(400, { error: "Lieu Shopify invalide." });
      }
      connection.location_id = input.locationId;
      connection.updated_at = new Date().toISOString();
      await saveConnection(connection);
      return reply(200, { connected: true, shop: connection.shop_domain, locationId: connection.location_id, locations });
    }

    const variants = await allVariants(connection);
    if (input.action === "from_shopify") {
      return reply(200, await importFromShopify(user.id, connection, variants));
    }
    if (input.action === "to_shopify") {
      const local = await getLocalProducts(user.id);
      return reply(200, await exportToShopify(connection, local, variants));
    }
    return reply(400, { error: "Action de synchronisation inconnue." });
  } catch (error) {
    console.error("ShopPilot Shopify sync error:", error);
    return reply(400, { error: error.message || "Synchronisation impossible." });
  }
}

export const config = { path: "/.netlify/functions/shopify-sync" };
