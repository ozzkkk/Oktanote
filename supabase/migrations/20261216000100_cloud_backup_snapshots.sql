-- Cloud backup snapshots, separate from existing sync and device backups.
-- Cloud backup snapshots are separate from sync records and local safety snapshots.
-- Each saved snapshot is validated and checksummed in the same transaction as
-- retention pruning. This migration does not move or delete any existing data.
begin;

create table if not exists public.oktanote_cloud_backups (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('auto', 'manual')),
  created_at timestamptz not null default clock_timestamp(),
  checksum text not null check (checksum ~ '^[a-f0-9]{64}$'),
  fingerprint text not null check (fingerprint ~ '^[a-f0-9]{64}$'),
  byte_size integer not null check (byte_size > 0 and byte_size <= 20971520),
  summary jsonb not null,
  payload jsonb not null
);
create index if not exists oktanote_cloud_backups_owner_date_idx
  on public.oktanote_cloud_backups (user_id, created_at desc, id desc);
alter table public.oktanote_cloud_backups enable row level security;
revoke all on table public.oktanote_cloud_backups from public, anon, authenticated;

-- The authenticated user's identity is taken exclusively from the JWT. The
-- caller cannot nominate another user. All mutations for one owner serialize.
create or replace function public.oktanote_save_cloud_backup(p_payload jsonb, p_kind text, p_expected_user uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
  v_checksum text;
  v_fingerprint text;
  v_size integer;
  v_summary jsonb;
  v_id uuid;
  v_created timestamptz;
  v_existing public.oktanote_cloud_backups%rowtype;
begin
  if v_user is null or v_user is distinct from p_expected_user then raise exception 'Hesap doğrulanamadı.' using errcode = '28000'; end if;
  if p_kind not in ('auto', 'manual') or p_kind is null then raise exception 'Geçersiz yedek türü.'; end if;
  if jsonb_typeof(p_payload) is distinct from 'object'
     or p_payload->>'format' is distinct from 'yakit-takip-backup'
     or jsonb_typeof(p_payload->'state') is distinct from 'object'
     or jsonb_typeof(p_payload->'state'->'vehicles') is distinct from 'array'
     or jsonb_array_length(p_payload->'state'->'vehicles') < 1
     or jsonb_typeof(p_payload->'photos') is distinct from 'object' then
    raise exception 'Yedek biçimi geçersiz.';
  end if;
  v_size := octet_length(p_payload::text);
  if v_size > 20971520 then raise exception 'Bulut yedeği 20 MB sınırını aşıyor; cihaz içi yedek korunuyor.'; end if;
  v_checksum := encode(extensions.digest(convert_to(p_payload::text, 'UTF8'), 'sha256'), 'hex');
  v_fingerprint := encode(extensions.digest(convert_to(((p_payload - 'createdAt' - 'appVersion') #- '{settings,lastBackupAt}')::text, 'UTF8'), 'sha256'), 'hex');
  v_summary := jsonb_build_object(
    'vehicles', jsonb_array_length(p_payload->'state'->'vehicles'),
    'refuels', case when jsonb_typeof(p_payload->'state'->'refuels') = 'array' then jsonb_array_length(p_payload->'state'->'refuels') else 0 end,
    'expenses', case when jsonb_typeof(p_payload->'state'->'expenses') = 'array' then jsonb_array_length(p_payload->'state'->'expenses') else 0 end,
    'photos', (select count(*) from jsonb_object_keys(p_payload->'photos'))
  );
  perform pg_advisory_xact_lock(hashtextextended('oktanote-cloud-backup:' || v_user::text, 0));
  if p_kind = 'auto' then
    select * into v_existing from public.oktanote_cloud_backups
      where user_id = v_user
      order by created_at desc, id desc limit 1;
    if found and v_existing.fingerprint = v_fingerprint and v_existing.checksum = encode(extensions.digest(convert_to(v_existing.payload::text, 'UTF8'), 'sha256'), 'hex') then
      return jsonb_build_object('id',v_existing.id,'created_at',v_existing.created_at,'reused',true,'summary',v_existing.summary,'byte_size',v_existing.byte_size);
    end if;
  end if;
  insert into public.oktanote_cloud_backups(user_id,kind,checksum,fingerprint,byte_size,summary,payload)
    values(v_user,p_kind,v_checksum,v_fingerprint,v_size,v_summary,p_payload)
    returning id,created_at into v_id,v_created;
  if not exists (select 1 from public.oktanote_cloud_backups where id=v_id and user_id=v_user
      and checksum=encode(extensions.digest(convert_to(payload::text,'UTF8'),'sha256'),'hex')) then
    raise exception 'Bulut yedeği doğrulanamadı; önceki yedekler korundu.';
  end if;
  delete from public.oktanote_cloud_backups where id in (
    select id from public.oktanote_cloud_backups where user_id=v_user and id <> v_id
    order by created_at desc,id desc offset 6
  );
  return jsonb_build_object('id',v_id,'created_at',v_created,'reused',false,'summary',v_summary,'byte_size',v_size);
end;
$$;

create or replace function public.oktanote_list_cloud_backups(p_expected_user uuid)
returns table(id uuid, kind text, created_at timestamptz, byte_size integer, summary jsonb)
language sql security definer stable set search_path = '' as $$
  select b.id,b.kind,b.created_at,b.byte_size,b.summary from public.oktanote_cloud_backups b
  where b.user_id = auth.uid() and b.user_id = p_expected_user order by b.created_at desc,b.id desc;
$$;

create or replace function public.oktanote_read_cloud_backup(p_id uuid, p_expected_user uuid)
returns jsonb language plpgsql security definer stable set search_path = '' as $$
declare v_backup public.oktanote_cloud_backups%rowtype;
begin
  if auth.uid() is null or auth.uid() is distinct from p_expected_user then raise exception 'Hesap doğrulanamadı.' using errcode = '28000'; end if;
  select * into v_backup from public.oktanote_cloud_backups where id=p_id and user_id=auth.uid();
  if not found then raise exception 'Yedek bulunamadı.'; end if;
  if v_backup.checksum is distinct from encode(extensions.digest(convert_to(v_backup.payload::text,'UTF8'),'sha256'),'hex') then
    raise exception 'Bulut yedeği bütünlük kontrolünden geçemedi.';
  end if;
  return v_backup.payload;
end;
$$;
revoke all on function public.oktanote_save_cloud_backup(jsonb,text,uuid) from public, anon;
revoke all on function public.oktanote_list_cloud_backups(p_expected_user uuid) from public, anon;
revoke all on function public.oktanote_read_cloud_backup(uuid,uuid) from public, anon;
grant execute on function public.oktanote_save_cloud_backup(jsonb,text,uuid) to authenticated;
grant execute on function public.oktanote_list_cloud_backups(p_expected_user uuid) to authenticated;
grant execute on function public.oktanote_read_cloud_backup(uuid,uuid) to authenticated;
commit;
