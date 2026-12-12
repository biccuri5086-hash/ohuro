-- テスト専用: Supabase Auth の最小限の再現（本番・開発の Supabase には適用しない）
-- ローカルの素の PostgreSQL には auth スキーマがないため、マイグレーションが参照する部分だけを用意する。
--  - auth.users: id とメールアドレスだけ
--  - auth.uid(): Supabase と同じく、リクエストの JWT の sub（request.jwt.claim.sub / request.jwt.claims）から利用者の ID を返す
-- 本物の Supabase では、これらは Supabase が用意する。マイグレーションに含めてはいけない。
create schema if not exists auth;

create table if not exists auth.users (
  id uuid primary key,
  email text
);

create or replace function auth.uid()
returns uuid
language sql
stable
as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim.sub', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
  )::uuid
$$;

grant usage on schema auth to anon, authenticated, service_role;
grant execute on function auth.uid() to anon, authenticated, service_role;
