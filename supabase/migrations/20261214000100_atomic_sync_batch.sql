-- Atomic record batch for Oktanote cloud synchronization.
-- The entire record upsert/delete batch and photo tombstones commit or roll back together.
-- SECURITY INVOKER keeps the caller's authenticated role and existing RLS policies in force.

begin;

create or replace function public.oktanote_apply_sync_batch(
  p_upserts jsonb default '[]'::jsonb,
  p_deletes jsonb default '[]'::jsonb,
  p_photo_tombstones jsonb default '[]'::jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_item jsonb;
  v_collection text;
  v_record_id text;
  v_expected_collection text;
  v_expected_record_id text;
  v_expected_revision bigint;
  v_photo_id text;
  v_affected integer;
  v_inserted integer := 0;
  v_updated integer := 0;
  v_deleted integer := 0;
  v_tombstoned integer := 0;
begin
  if v_user is null then
    raise exception 'Oktanote sync requires an authenticated user';
  end if;

  if jsonb_typeof(p_upserts) is distinct from 'array'
     or jsonb_typeof(p_deletes) is distinct from 'array'
     or jsonb_typeof(p_photo_tombstones) is distinct from 'array' then
    raise exception 'Invalid Oktanote sync batch payload';
  end if;

  -- Serialize atomic batches for the same user. This complements row revisions
  -- and prevents two current Oktanote clients from interleaving their batches.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(v_user::text, 0)
  );

  for v_item in
    select value from pg_catalog.jsonb_array_elements(p_upserts) as items(value)
  loop
    v_collection := v_item->>'collection';
    v_record_id := v_item->>'record_id';
    v_expected_collection := coalesce(v_item->>'expected_collection', v_collection);
    v_expected_record_id := coalesce(v_item->>'expected_record_id', v_record_id);

    if v_collection is null or v_record_id is null
       or jsonb_typeof(v_item->'data') is distinct from 'object' then
      raise exception 'Invalid upsert item in Oktanote sync batch';
    end if;

    if nullif(v_item->>'expected_revision', '') is null then
      insert into public.user_records (user_id, collection, record_id, data)
      values (v_user, v_collection, v_record_id, v_item->'data');
      v_inserted := v_inserted + 1;
    else
      v_expected_revision := (v_item->>'expected_revision')::bigint;

      update public.user_records
         set collection = v_collection,
             record_id = v_record_id,
             data = v_item->'data'
       where user_id = v_user
         and collection = v_expected_collection
         and record_id = v_expected_record_id
         and revision = v_expected_revision;

      get diagnostics v_affected = row_count;
      if v_affected <> 1 then
        raise exception 'Oktanote sync revision conflict for %/%',
          v_expected_collection, v_expected_record_id;
      end if;
      v_updated := v_updated + 1;
    end if;
  end loop;

  for v_item in
    select value from pg_catalog.jsonb_array_elements(p_deletes) as items(value)
  loop
    v_expected_collection := v_item->>'expected_collection';
    v_expected_record_id := v_item->>'expected_record_id';

    if v_expected_collection is null or v_expected_record_id is null
       or nullif(v_item->>'expected_revision', '') is null then
      raise exception 'Invalid delete item in Oktanote sync batch';
    end if;

    v_expected_revision := (v_item->>'expected_revision')::bigint;

    delete from public.user_records
     where user_id = v_user
       and collection = v_expected_collection
       and record_id = v_expected_record_id
       and revision = v_expected_revision;

    get diagnostics v_affected = row_count;
    if v_affected <> 1 then
      raise exception 'Oktanote sync delete revision conflict for %/%',
        v_expected_collection, v_expected_record_id;
    end if;
    v_deleted := v_deleted + 1;
  end loop;

  for v_photo_id in
    select distinct value
      from pg_catalog.jsonb_array_elements_text(p_photo_tombstones) as ids(value)
  loop
    -- Recheck after this batch's record mutations: never tombstone a photo
    -- that is still referenced by any of the user's cloud refuel records.
    if exists (
      select 1
        from public.user_records as record_row
        cross join lateral pg_catalog.jsonb_array_elements_text(
          case
            when jsonb_typeof(record_row.data->'photos') = 'array'
              then record_row.data->'photos'
            else '[]'::jsonb
          end
        ) as photo_ref(value)
       where record_row.user_id = v_user
         and record_row.collection = 'refuels'
         and photo_ref.value = 'idb:' || v_photo_id
    ) then
      raise exception 'Oktanote photo % is still referenced by a cloud record', v_photo_id;
    end if;

    update public.user_photos
       set deleted_at = coalesce(deleted_at, pg_catalog.now())
     where user_id = v_user
       and photo_id = v_photo_id
       and deleted_at is null;

    get diagnostics v_affected = row_count;
    v_tombstoned := v_tombstoned + v_affected;
  end loop;

  return pg_catalog.jsonb_build_object(
    'inserted', v_inserted,
    'updated', v_updated,
    'deleted', v_deleted,
    'photo_tombstones', v_tombstoned
  );
end;
$$;

revoke all on function public.oktanote_apply_sync_batch(jsonb, jsonb, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.oktanote_apply_sync_batch(jsonb, jsonb, jsonb)
  to authenticated;

commit;
