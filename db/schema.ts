import { index, pgTable, text, timestamp } from "drizzle-orm/pg-core";

// Boutiques Shopify connectées. Le jeton d'accès est chiffré (AES-256-GCM)
// avant d'être enregistré et n'est jamais renvoyé au navigateur.
export const shopifyShops = pgTable("shopify_shops", {
  shop: text().primaryKey(),
  accessTokenEncrypted: text("access_token_encrypted").notNull(),
  scope: text().notNull().default(""),
  installedAt: timestamp("installed_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

// Sessions navigateur : seul un identifiant aléatoire est placé dans un cookie
// HttpOnly. La base ne conserve que son empreinte SHA-256.
export const shopifySessions = pgTable(
  "shopify_sessions",
  {
    idHash: text("id_hash").primaryKey(),
    shop: text()
      .notNull()
      .references(() => shopifyShops.shop, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (t) => [index("shopify_sessions_shop_idx").on(t.shop)],
);
