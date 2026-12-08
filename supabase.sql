-- ProGestion — migration DÉJÀ APPLIQUÉE sur le projet qpmxaxcyvwqhjhcbbjhc (conservée pour mémoire)

-- 1) Synchronisation du compte
create table if not exists public.user_data (
  user_id uuid primary key references auth.users(id) on delete cascade,
  settings jsonb default '{}'::jsonb, clients jsonb default '[]'::jsonb,
  articles jsonb default '[]'::jsonb, counters jsonb default '{}'::jsonb,
  updated_at timestamptz default now()
);
alter table public.user_data enable row level security;
create policy user_data_own on public.user_data for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

-- 2) Limite de documents côté serveur : user_settings.doc_limit (10 par défaut), admins exclus
--    Pour augmenter la limite d'un client :
--    update public.user_settings set doc_limit = 1000 where user_id = '<uuid>';
create or replace function public.enforce_doc_limit() returns trigger
language plpgsql security definer set search_path = public as $$
declare lim int;
begin
  if public.is_admin() then return new; end if;
  select coalesce((select doc_limit from public.user_settings where user_id = new.user_id), 10) into lim;
  if (select count(*) from public.documents where user_id = new.user_id) >= lim then
    raise exception 'doc_limit_reached' using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger documents_limit before insert on public.documents
  for each row execute function public.enforce_doc_limit();

-- 3) Codes d'accès (migration "progestion_access_codes", déjà appliquée)
--    Tables/fonctions : access_codes, generate_access_code(limite, note) [admin],
--    list_access_codes() [admin], redeem_code(code) [utilisateur connecté].
--    Un code ne sert qu'une fois et relève user_settings.doc_limit.

-- 4) Validation des comptes par l'administrateur, sans paiement (migration "progestion_account_validation_no_payment", appliquée)
--    user_roles.access_status : 'pending' (nouveau compte) | 'active' | 'rejected' (bloqué).
--    Fonctions : my_access(), admin_list_users(), admin_update_user(), admin_delete_user() ; redeem_code() active aussi le compte.
--    enforce_doc_limit() refuse l'enregistrement si le compte n'est pas actif (account_not_active) ou si la limite est atteinte.
--    Edge Function utilisée : create-user (création de compte par l'admin). "kkiapay-verify" n'est plus utilisée (supprimable).
