-- アプリ本体のユーザーのプロフィール（Issue #118・#137・D-034・D-037・D-038）
--  - ログインは Supabase Auth のメールに届く 6 桁のコード（パスワードなし。D-038）。メールアドレスは auth.users にだけ置き、
--    このテーブルには入れない（ゲームのデータは user_id だけで結び付ける）
--  - 事前登録（waitlist スキーマ）とは結び付けない（同意の範囲が違うため）
--  - プロフィールの行は、auth.users に行ができたときにトリガーで作る。クライアントからの INSERT・DELETE は許さない
--  - 本人だけが読める・表示名だけを変えられる（RLS）。アカウントを消すと行も消える（on delete cascade）

create table public.profiles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  display_name text check (display_name is null or char_length(display_name) between 1 and 20),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.profiles enable row level security;
alter table public.profiles force row level security;

-- 権限: 既定の権限をすべて外してから、必要な分だけ与える
revoke all on public.profiles from public;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on public.profiles from anon';
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke all on public.profiles from authenticated';
    execute 'grant select on public.profiles to authenticated';
    execute 'grant update (display_name) on public.profiles to authenticated';
  end if;
end
$$;

create policy profiles_select_own on public.profiles
  for select to authenticated
  using (user_id = (select auth.uid()));

create policy profiles_update_own on public.profiles
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- 更新日時はサーバー（DB）で決める
create function public.profiles_touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger profiles_touch_updated_at
  before update on public.profiles
  for each row execute function public.profiles_touch_updated_at();

-- auth.users に行ができたら、空のプロフィールを作る（メールアドレスなどはコピーしない）
create function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (user_id) values (new.id)
  on conflict (user_id) do nothing;
  return new;
end;
$$;

revoke all on function public.handle_new_auth_user() from public;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_auth_user();
