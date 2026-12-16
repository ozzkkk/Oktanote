// Isolated PostgreSQL behavioural tests for the cloud-backup migration.
// Install @electric-sql/pglite in a temporary directory and set PGLITE_ROOT to
// its node_modules/@electric-sql/pglite directory before running this script.
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import { join } from 'node:path';
const root = process.env.PGLITE_ROOT;
if (!root) throw new Error('Set PGLITE_ROOT to an installed @electric-sql/pglite package');
const { PGlite } = await import(pathToFileURL(join(root, 'dist/index.js')));
const { pgcrypto } = await import(pathToFileURL(join(root, 'dist/contrib/pgcrypto.js')));
const db = new PGlite({ extensions: { pgcrypto } });
const u1 = '10000000-0000-0000-0000-000000000001';
const u2 = '10000000-0000-0000-0000-000000000002';
try {
  await db.exec(`create role anon; create role authenticated; create schema auth;
    create schema extensions; create extension pgcrypto with schema extensions;
    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth to authenticated, anon;
    grant execute on function auth.uid() to authenticated, anon;
    insert into auth.users values ('${u1}'), ('${u2}');`);
  await db.exec(await readFile(new URL('../supabase/migrations/20261216000100_cloud_backup_snapshots.sql', import.meta.url), 'utf8'));
  await db.exec(`select set_config('request.jwt.claim.sub', '${u1}', false)`);
  const payload = n => ({format:'yakit-takip-backup',version:7,createdAt:`2026-01-${String(n).padStart(2,'0')}`,settings:{lastBackupAt:null},state:{vehicles:[{id:'v1',name:`test ${n}`}],refuels:[],expenses:[]},photos:{}});
  const save = async (p, kind='auto') => (await db.query('select public.oktanote_save_cloud_backup($1::jsonb,$2,auth.uid()) as result',[JSON.stringify(p),kind])).rows[0].result;
  const list = async () => (await db.query('select * from public.oktanote_list_cloud_backups(auth.uid())')).rows;
  await assert.rejects(db.query('select public.oktanote_save_cloud_backup($1::jsonb,$2,$3)', [JSON.stringify(payload(1)),'auto',u2]), /Hesap doğrulanamadı/, 'session switch cannot write to a different account');
  const first = await save(payload(1));
  assert.equal(first.reused, false);
  assert.equal((await save({...payload(1),createdAt:'2026-06-01'})).reused, true, 'unchanged automatic payload reuses latest');
  assert.equal((await save(payload(1),'manual')).reused, false, 'manual backups count individually');
  for (let n=2;n<=8;n++) await save(payload(n));
  assert.equal((await list()).length,7,'retention includes manual and automatic snapshots');
  assert.equal((await save(payload(2))).reused,false,'returning to older contents is a new restore point');
  const before = await list();
  await assert.rejects(save({format:'invalid'},'auto'));
  assert.deepEqual(await list(), before, 'invalid insert never prunes existing backups');
  await db.exec(`create function public.fail_backup_prune() returns trigger language plpgsql as $$
    begin raise exception 'injected prune failure'; end $$;
    create trigger fail_backup_prune before delete on public.oktanote_cloud_backups
      for each row execute function public.fail_backup_prune();`);
  await assert.rejects(save(payload(9)), /injected prune failure/);
  assert.deepEqual(await list(), before, 'failed prune rolls back the new insert and keeps all previous snapshots');
  await db.exec('drop trigger fail_backup_prune on public.oktanote_cloud_backups; drop function public.fail_backup_prune()');
  const chosen = before[0];
  const got = (await db.query('select public.oktanote_read_cloud_backup($1,auth.uid()) as payload',[chosen.id])).rows[0].payload;
  assert.equal(got.state.vehicles[0].name,'test 2');
  await db.exec(`select set_config('request.jwt.claim.sub', '${u2}', false)`);
  assert.equal((await list()).length,0,'other user cannot list snapshots');
  await assert.rejects(db.query('select public.oktanote_read_cloud_backup($1,auth.uid())',[chosen.id]),/bulunamadı/);
  await save(payload(1));
  assert.equal((await list()).length,1);
  await db.exec(`select set_config('request.jwt.claim.sub', '${u1}', false)`);
  assert.equal((await list()).length,7,'other user cannot affect retention');
  await db.exec(`update public.oktanote_cloud_backups set payload = payload || '{"tampered":true}'::jsonb where id='${chosen.id}'`);
  await assert.rejects(db.query('select public.oktanote_read_cloud_backup($1,auth.uid())',[chosen.id]),/bütünlük/);
  await db.exec('set role authenticated');
  assert.equal((await list()).length, 7, 'authenticated user can use permitted list RPC');
  await assert.rejects(db.query('select * from public.oktanote_cloud_backups'),/permission denied/);
  await db.exec('reset role; set role anon');
  await assert.rejects(db.query("select * from public.oktanote_list_cloud_backups(null)"),/permission denied/);
  await db.exec('reset role');
  await db.exec(`delete from auth.users where id='${u1}'`);
  assert.equal((await db.query(`select count(*)::int n from public.oktanote_cloud_backups where user_id='${u1}'`)).rows[0].n,0,'account deletion cascades');
  console.log('PASS cloud backup database: isolation, integrity, retention, permissions, cascade');
} finally { await db.close(); }
