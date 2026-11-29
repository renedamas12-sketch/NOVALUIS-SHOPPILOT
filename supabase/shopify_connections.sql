-- Shopify connection tokens stay server-side; no client-side RLS policies.
create table if not exists public.shopify_connections (
  user_id uuid primary key references auth.users(id) on delete cascade,
  shop_domain text not null unique,
  access_token text not null,
  refresh_token text not null,
  expires_at timestamptz not null,
  refresh_token_expires_at timestamptz not null,
  scopes text[] not null default '{}',
  location_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.shopify_connections enable row level security;
revoke all on table public.shopify_connections from anon, authenticated;
grant all on table public.shopify_connections to service_role;
