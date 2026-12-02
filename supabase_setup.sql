-- 등정 체크 동기화용 Supabase 설정 (별도 프로젝트의 SQL Editor에서 한 번 실행)
-- 테이블은 직접 접근을 막고, "동기화 코드"를 아는 사람만 RPC 함수로 읽고 쓸 수 있습니다.

create table if not exists public.hike_checks (
  sync_key   text        not null,
  page       text        not null,
  data       jsonb       not null,
  updated_at timestamptz not null default now(),
  primary key (sync_key, page)
);

alter table public.hike_checks enable row level security;   -- 정책을 만들지 않으므로 REST로는 접근 불가
revoke all on public.hike_checks from anon, authenticated;

create or replace function public.hike_get(p_key text, p_page text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare r public.hike_checks;
begin
  if length(coalesce(p_key, '')) < 12 then raise exception 'key too short'; end if;
  select * into r from public.hike_checks where sync_key = p_key and page = p_page;
  if not found then return null; end if;
  return jsonb_build_object('data', r.data, 'updated_at', r.updated_at);
end $$;

create or replace function public.hike_set(p_key text, p_page text, p_data jsonb)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  if length(coalesce(p_key, '')) < 12 then raise exception 'key too short'; end if;
  if p_page not in ('100mountains', 'myeongsan100plus') then raise exception 'bad page'; end if;
  if pg_column_size(p_data) > 20000 then raise exception 'too large'; end if;
  insert into public.hike_checks (sync_key, page, data, updated_at)
  values (p_key, p_page, p_data, now())
  on conflict (sync_key, page) do update set data = excluded.data, updated_at = now();
end $$;

revoke all on function public.hike_get(text, text) from public;
revoke all on function public.hike_set(text, text, jsonb) from public;
grant execute on function public.hike_get(text, text) to anon;
grant execute on function public.hike_set(text, text, jsonb) to anon;
