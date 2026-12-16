-- Run only on a disposable Postgres database with email_verification.sql.
begin;
do $$
declare
  pending uuid := gen_random_uuid();
  legacy uuid := gen_random_uuid();
begin
  insert into auth.users(id,email,raw_app_meta_data) values
    (pending,'new@example.com','{"requires_email_verification":true}'),
    (legacy,'existing@example.com','{}');
  assert not has_function_privilege('anon','public.issue_email_verification(text,text,uuid)','execute');
  assert not has_table_privilege('authenticated','public.email_verification_links','select');
  assert public.issue_email_verification('new@example.com','first',null) = 'new@example.com';
  assert public.issue_email_verification('new@example.com','soon',null) is null;
  assert public.issue_email_verification('existing@example.com','public',null) is null;
  assert public.issue_email_verification('existing@example.com','wrong',pending) is null;
  assert public.issue_email_verification('existing@example.com','own',legacy) = 'existing@example.com';
  update public.email_verification_links set issued_at = now() - interval '2 minutes' where user_id = pending;
  assert public.issue_email_verification('new@example.com','second',null) = 'new@example.com';
  assert not exists (select from public.email_verification_links where token_hash = 'first');
  update auth.users set raw_app_meta_data = '{"verified_email":"existing@example.com"}' where id = legacy;
  assert public.issue_email_verification('existing@example.com','verified',legacy) is null;
end $$;
rollback;
