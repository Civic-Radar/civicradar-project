-- SRS-407.6. Apply once on Supabase before enabling signup verification.
-- New residents do not have a public.user_accounts row until first sign-in.
create table if not exists public.email_verification_links (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  token_hash text unique not null,
  issued_at timestamptz not null default now()
);
alter table public.email_verification_links enable row level security;
revoke all on public.email_verification_links from public, anon, authenticated;
grant select, delete on public.email_verification_links to service_role;

-- Only pending registrations can request a link without a session. Existing
-- residents must request one for their own address while signed in.
create or replace function public.issue_email_verification(address text, digest_hex text, resident_id uuid)
returns text language sql security definer set search_path = '' as $$
  insert into public.email_verification_links as links(user_id, email, token_hash)
  select id, email, digest_hex from auth.users
  where lower(email) = lower(address) and deleted_at is null
    and (id = resident_id or (resident_id is null and raw_app_meta_data->>'requires_email_verification' = 'true'))
    and raw_app_meta_data->>'verified_email' is distinct from email
  on conflict (user_id) do update
    set email = excluded.email, token_hash = excluded.token_hash, issued_at = now()
    where links.issued_at <= now() - interval '1 minute'
  returning email;
$$;
revoke all on function public.issue_email_verification(text,text,uuid) from public, anon, authenticated;
grant execute on function public.issue_email_verification(text,text,uuid) to service_role;
