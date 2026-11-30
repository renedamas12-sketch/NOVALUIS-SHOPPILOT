-- ShopPilot V14 : abonnements Stripe et règles d'équipe liées au forfait.
--
-- Prérequis : migrations V12 (202611300001_team_tasks.sql) et V13
-- (202612010001_team_workspaces.sql) déjà appliquées, ainsi que la table
-- public.shoppilot_donnees utilisée par l'application.
-- Le nom de fichier est classé juste après V13 car cette migration remplace des
-- politiques V13 : appliquée avant V13, elle serait écrasée par celle-ci.
--
-- ATTENTION : n'appliquez cette migration qu'une fois Stripe configuré (variables
-- Netlify, produits/prix, webhook) et l'abonnement Équipe du propriétaire actif.
-- Dès son application, les membres invités d'une boutique sans forfait Équipe
-- actif perdent l'accès partagé.
--
-- Idempotente : peut être exécutée plusieurs fois sans effet supplémentaire.
--
-- Principes :
--  * billing_subscriptions n'est lisible que par son propriétaire (RLS) et n'est
--    modifiable que par le serveur (rôle service_role, via le webhook Stripe).
--  * Inviter un membre exige un forfait Équipe actif ; 5 comptes maximum au total
--    (propriétaire + 4 membres). Le contrôle est fait dans la base, sous verrou,
--    donc impossible à contourner depuis le navigateur ou par requêtes simultanées.
--  * Statuts Stripe donnant droit au forfait : active, trialing, past_due
--    (past_due = relances de paiement en cours). unpaid, canceled, incomplete,
--    incomplete_expired et paused retirent les droits.
--  * Si l'abonnement Équipe devient inactif, les membres perdent immédiatement
--    l'accès partagé (données, tâches, rôle responsable). Les invitations sont
--    conservées : l'accès revient automatiquement si l'abonnement est réactivé.

begin;

/* ------------------------------------------------------------------ */
/* 1. Table des abonnements                                            */
/* ------------------------------------------------------------------ */

create table if not exists public.billing_subscriptions (
  user_id uuid primary key references auth.users(id) on delete cascade,
  stripe_customer_id text unique,
  stripe_subscription_id text unique,
  plan text check (plan is null or plan in ('solo', 'pro', 'team')),
  billing_interval text check (billing_interval is null or billing_interval in ('month', 'year')),
  status text not null default 'none' check (length(status) between 1 and 40),
  price_id text,
  cancel_at_period_end boolean not null default false,
  current_period_end timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.billing_subscriptions enable row level security;

drop policy if exists "Owners read their subscription" on public.billing_subscriptions;
create policy "Owners read their subscription" on public.billing_subscriptions
  for select to authenticated
  using (user_id = (select auth.uid()));

-- Aucune écriture depuis le navigateur : seul le serveur (service_role) écrit.
revoke all on public.billing_subscriptions from public, anon, authenticated;
grant select on public.billing_subscriptions to authenticated;
grant select, insert, update, delete on public.billing_subscriptions to service_role;

/* ------------------------------------------------------------------ */
/* 2. Fonctions d'écriture réservées au serveur (webhook / checkout)   */
/* ------------------------------------------------------------------ */

-- Associe un client Stripe à un compte. Conserve le client existant s'il y en a un.
create or replace function public.billing_link_customer(p_user_id uuid, p_customer_id text)
returns text
language plpgsql security definer
set search_path = ''
as $$
declare
  v_customer text;
begin
  if p_user_id is null or p_customer_id is null or p_customer_id !~ '^cus_[A-Za-z0-9]+$' then
    raise exception 'Paramètres de facturation invalides';
  end if;
  insert into public.billing_subscriptions (user_id, stripe_customer_id)
  values (p_user_id, p_customer_id)
  on conflict (user_id) do update
    set stripe_customer_id = coalesce(public.billing_subscriptions.stripe_customer_id, excluded.stripe_customer_id),
        updated_at = now()
  returning stripe_customer_id into v_customer;
  return v_customer;
end;
$$;

-- Enregistre l'état d'un abonnement tel que lu chez Stripe.
-- Un événement concernant un ancien abonnement terminé n'écrase jamais
-- un abonnement plus récent encore actif.
create or replace function public.billing_apply_subscription(
  p_user_id uuid,
  p_customer_id text,
  p_subscription_id text,
  p_plan text,
  p_interval text,
  p_status text,
  p_price_id text,
  p_cancel_at_period_end boolean,
  p_current_period_end timestamptz
)
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  if p_user_id is null or p_subscription_id is null or p_subscription_id !~ '^sub_[A-Za-z0-9]+$' then
    raise exception 'Paramètres d''abonnement invalides';
  end if;

  -- Libère l'identifiant d'abonnement s'il était rattaché à un autre compte.
  update public.billing_subscriptions
     set stripe_subscription_id = null, updated_at = now()
   where stripe_subscription_id = p_subscription_id
     and user_id <> p_user_id;

  insert into public.billing_subscriptions as b (
    user_id, stripe_customer_id, stripe_subscription_id, plan, billing_interval,
    status, price_id, cancel_at_period_end, current_period_end, updated_at
  )
  values (
    p_user_id, p_customer_id, p_subscription_id, p_plan, p_interval,
    coalesce(p_status, 'none'), p_price_id, coalesce(p_cancel_at_period_end, false), p_current_period_end, now()
  )
  on conflict (user_id) do update
    set stripe_customer_id = coalesce(excluded.stripe_customer_id, b.stripe_customer_id),
        stripe_subscription_id = excluded.stripe_subscription_id,
        plan = excluded.plan,
        billing_interval = excluded.billing_interval,
        status = excluded.status,
        price_id = excluded.price_id,
        cancel_at_period_end = excluded.cancel_at_period_end,
        current_period_end = excluded.current_period_end,
        updated_at = now()
    where not (
      b.stripe_subscription_id is not null
      and b.stripe_subscription_id <> excluded.stripe_subscription_id
      and b.status in ('active', 'trialing', 'past_due')
      and excluded.status not in ('active', 'trialing', 'past_due')
    );
end;
$$;

revoke all on function public.billing_link_customer(uuid, text) from public, anon, authenticated;
revoke all on function public.billing_apply_subscription(uuid, text, text, text, text, text, text, boolean, timestamptz) from public, anon, authenticated;
grant execute on function public.billing_link_customer(uuid, text) to service_role;
grant execute on function public.billing_apply_subscription(uuid, text, text, text, text, text, text, boolean, timestamptz) to service_role;

/* ------------------------------------------------------------------ */
/* 3. Règles d'équipe                                                  */
/* ------------------------------------------------------------------ */

-- Forfait Équipe actif pour ce propriétaire ? (usage interne uniquement)
create or replace function public.has_active_team_plan(p_owner_id uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.billing_subscriptions b
    where b.user_id = p_owner_id
      and b.plan = 'team'
      and b.status in ('active', 'trialing', 'past_due')
  );
$$;
revoke all on function public.has_active_team_plan(uuid) from public, anon, authenticated;
grant execute on function public.has_active_team_plan(uuid) to service_role;

-- L'utilisateur connecté est-il membre invité de cette boutique, avec un forfait Équipe actif ?
-- Seuls les 4 premiers membres (ordre d'invitation) ont accès : si une boutique V13
-- comptait déjà plus de 4 membres, les invitations les plus récentes restent suspendues.
create or replace function public.has_team_access(p_owner_id uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select public.has_active_team_plan(p_owner_id)
    and exists (
      select 1
        from (
          select m.member_email
            from public.team_members m
           where m.owner_id = p_owner_id
           order by m.added_at, m.id
           limit 4
        ) seated
       where lower(seated.member_email) = lower(coalesce((select auth.jwt() ->> 'email'), ''))
    );
$$;
revoke all on function public.has_team_access(uuid) from public, anon;
grant execute on function public.has_team_access(uuid) to authenticated;

-- Plafond de places : validation atomique à chaque ajout de membre.
create or replace function public.enforce_team_seat_limit()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_members integer;
begin
  if tg_op = 'UPDATE' and new.owner_id = old.owner_id then
    return new;
  end if;

  -- Sérialise les ajouts concurrents pour une même boutique.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('shoppilot_team_seats:' || new.owner_id::text, 0)
  );

  if not public.has_active_team_plan(new.owner_id) then
    raise exception using
      errcode = 'P0001',
      message = 'SHOPPILOT_TEAM_PLAN_REQUIRED',
      detail = 'Un forfait Équipe actif est requis pour inviter des membres.';
  end if;

  select count(*) into v_members from public.team_members where owner_id = new.owner_id;
  if v_members >= 4 then
    raise exception using
      errcode = 'P0001',
      message = 'SHOPPILOT_TEAM_SEATS_FULL',
      detail = 'Le forfait Équipe comprend 5 comptes au total : le propriétaire et 4 membres.';
  end if;

  return new;
end;
$$;
revoke all on function public.enforce_team_seat_limit() from public, anon, authenticated;

drop trigger if exists team_members_enforce_seat_limit on public.team_members;
create trigger team_members_enforce_seat_limit
  before insert or update of owner_id on public.team_members
  for each row execute function public.enforce_team_seat_limit();

-- Résumé des places pour le propriétaire connecté.
create or replace function public.team_seat_summary()
returns table (
  team_plan_active boolean,
  plan text,
  status text,
  member_count integer,
  total_accounts integer,
  max_accounts integer
)
language sql stable security definer
set search_path = ''
as $$
  select
    public.has_active_team_plan((select auth.uid())),
    (select b.plan from public.billing_subscriptions b where b.user_id = (select auth.uid())),
    coalesce((select b.status from public.billing_subscriptions b where b.user_id = (select auth.uid())), 'none'),
    (select count(*)::integer from public.team_members m where m.owner_id = (select auth.uid())),
    1 + (select count(*)::integer from public.team_members m where m.owner_id = (select auth.uid())),
    5;
$$;
revoke all on function public.team_seat_summary() from public, anon;
grant execute on function public.team_seat_summary() to authenticated;

-- Invitations reçues par l'utilisateur connecté, y compris celles suspendues.
create or replace function public.my_team_memberships()
returns table (
  owner_id uuid,
  workspace_name text,
  role text,
  added_at timestamptz,
  access_active boolean
)
language sql stable security definer
set search_path = ''
as $$
  select m.owner_id, m.workspace_name, m.role, m.added_at, public.has_team_access(m.owner_id)
    from public.team_members m
   where lower(m.member_email) = lower(coalesce((select auth.jwt() ->> 'email'), ''))
   order by m.added_at;
$$;
revoke all on function public.my_team_memberships() from public, anon;
grant execute on function public.my_team_memberships() to authenticated;

/* ------------------------------------------------------------------ */
/* 4. Retrait des droits partagés sans forfait Équipe actif            */
/*    (remplace les politiques V13 du même nom)                        */
/* ------------------------------------------------------------------ */

-- Un membre ne voit l'invitation (et donc la boutique dans ShopPilot) que si le
-- forfait Équipe du propriétaire est actif. Le propriétaire voit toujours ses membres.
drop policy if exists "Team members visible to owner or invitee" on public.team_members;
create policy "Team members visible to owner or invitee" on public.team_members
  for select to authenticated
  using (owner_id = (select auth.uid()) or public.has_team_access(owner_id));

drop policy if exists "ShopPilot team members read workspace data" on public.shoppilot_donnees;
create policy "ShopPilot team members read workspace data" on public.shoppilot_donnees
  for select to authenticated
  using (public.has_team_access(shoppilot_donnees.user_id));

drop policy if exists "ShopPilot team members add workspace data" on public.shoppilot_donnees;
create policy "ShopPilot team members add workspace data" on public.shoppilot_donnees
  for insert to authenticated
  with check (public.has_team_access(shoppilot_donnees.user_id));

drop policy if exists "ShopPilot team members update workspace data" on public.shoppilot_donnees;
create policy "ShopPilot team members update workspace data" on public.shoppilot_donnees
  for update to authenticated
  using (public.has_team_access(shoppilot_donnees.user_id))
  with check (public.has_team_access(shoppilot_donnees.user_id));

create or replace function public.is_team_manager(p_owner_id uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select (select auth.uid()) = p_owner_id
    or (
      public.has_team_access(p_owner_id)
      and exists (
        select 1 from public.team_members m
        where m.owner_id = p_owner_id
          and lower(m.member_email) = lower(coalesce((select auth.jwt() ->> 'email'), ''))
          and m.role = 'manager'
      )
    );
$$;
revoke all on function public.is_team_manager(uuid) from public, anon;
grant execute on function public.is_team_manager(uuid) to authenticated;

drop policy if exists "Team tasks visible to owner or assignee" on public.team_tasks;
create policy "Team tasks visible to owner or assignee" on public.team_tasks
  for select to authenticated
  using (
    owner_id = (select auth.uid())
    or (
      lower(assignee_email) = lower(coalesce((select auth.jwt() ->> 'email'), ''))
      and public.has_team_access(team_tasks.owner_id)
    )
  );

create or replace function public.update_team_task_status(p_task_id bigint, p_status text)
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  if p_status not in ('À faire', 'En cours', 'Terminé') then
    raise exception 'Statut non autorisé';
  end if;
  update public.team_tasks t
     set status = p_status, updated_at = now()
   where t.id = p_task_id
     and (
       t.owner_id = (select auth.uid())
       or (
         lower(t.assignee_email) = lower(coalesce((select auth.jwt() ->> 'email'), ''))
         and public.has_team_access(t.owner_id)
       )
     );
  if not found then raise exception 'Tâche introuvable ou accès refusé'; end if;
end;
$$;
revoke all on function public.update_team_task_status(bigint, text) from public, anon;
grant execute on function public.update_team_task_status(bigint, text) to authenticated;

commit;
