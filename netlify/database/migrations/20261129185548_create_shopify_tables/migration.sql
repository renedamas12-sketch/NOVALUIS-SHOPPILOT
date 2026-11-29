CREATE TABLE "shopify_sessions" (
	"id_hash" text PRIMARY KEY,
	"shop" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "shopify_shops" (
	"shop" text PRIMARY KEY,
	"access_token_encrypted" text NOT NULL,
	"scope" text DEFAULT '' NOT NULL,
	"installed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "shopify_sessions_shop_idx" ON "shopify_sessions" ("shop");--> statement-breakpoint
ALTER TABLE "shopify_sessions" ADD CONSTRAINT "shopify_sessions_shop_shopify_shops_shop_fkey" FOREIGN KEY ("shop") REFERENCES "shopify_shops"("shop") ON DELETE CASCADE;