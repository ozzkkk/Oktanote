# Oktanote Supabase database and optional sync

## Database setup

For a new Supabase project:

1. Open the Supabase Dashboard and select the Oktanote cloud project.
2. Open **SQL Editor** and choose **New query**.
3. Run the complete contents of `migrations/20261130000100_create_user_sync_schema.sql`.
4. Run the complete contents of `migrations/20261214000100_atomic_sync_batch.sql`.
5. Run `migrations/20261216000100_cloud_backup_snapshots.sql` to enable account-bound cloud snapshots.

For the connected Oktanote-Cloud project, the `20261214000100_atomic_sync_batch` migration has been applied (Supabase migration history version: `20261214095745`, name: `atomic_sync_batch`). Function privileges, SECURITY INVOKER status, trigger installation, an empty RPC call, and rollback/photo-reference failure-injection checks were verified.

The base migration creates:
- `public.user_records`: per-user JSON records for vehicles, refuels, expenses, trips, reminders, recurring entries and the budgets/active-vehicle snapshot.
- `public.user_photos`: per-user photo metadata.
- `oktanote-private`: private Storage bucket (15 MiB maximum; JPEG, PNG, WebP and AVIF).

The atomic-sync migration adds:
- `public.oktanote_apply_sync_batch`: one authenticated RPC that applies record inserts, updates, deletes and photo tombstones in a single PostgreSQL transaction.
- Optimistic revision checks for every updated or deleted record. A conflict aborts the complete batch.
- Per-user transaction locks for record writes, including writes from older app clients.
- A guard that rejects new refuel records referencing an already tombstoned photo.

The RPC is **SECURITY INVOKER**. It runs under the authenticated user's role and existing RLS policies; execution is granted only to `authenticated`. The browser never receives a service-role key.

## App sync behavior (v12.9.40)

- Sync is **off by default**. Opening or signing into an account does not upload local data.
- The user must explicitly enable cloud sync. Sync may run on startup, before in-app exit, or manually; page closing is best-effort and may be interrupted by the browser.
- Before each sync attempt, Oktanote creates a local safety backup including photos. The backup payload is schema-validated and stored with a SHA-256 checksum; checksum is verified before restoring. Older local backups without checksums remain restorable after schema validation. A safety backup with a photo-read warning blocks sync and restore.
- Records are reconciled by collection and record ID against a per-user, per-device baseline.
- If both the device and cloud changed the same record differently, the operation stops before the cloud batch and saves a per-account conflict snapshot on that device. The account panel displays both JSON versions; the user chooses the local or cloud copy for each conflict before retrying. Choices are tied to a fingerprint of the exact compared versions and are discarded if either side changes.
- Record inserts, updates, deletes and photo deletion tombstones are committed together by the atomic RPC. If any revision check fails, the entire database batch is rolled back.
- The record baseline and photo baseline are stored together in one local key and advanced only after the cloud snapshot is verified.
- Photo additions/downloads are synchronized. Existing cloud photos are compared using SHA-256; a different file with the same photo ID is rejected instead of overwritten. A photo is tombstoned only when no merged refuel record references it.
- Photo uploads and metadata preparation occur before the record transaction. If a later step fails, an unreferenced cloud object may remain temporarily, but no record is advanced to reference it and the next sync can reconcile it.
- Turning sync off does not delete cloud records or local data.

## Current scope / limitations

- The current version transfers vehicles, refuels, expenses, trips, reminders, recurring entries, budgets and photo files.
- Conflict resolution supports choosing the device copy or cloud copy per conflicting record. It does not automatically merge individual fields; review both versions before choosing. Never reset local data to bypass a conflict.
- Photo additions/downloads are synchronized and existing files are SHA-256 checked. Photo tombstones propagate deletions; no sync is guaranteed while the app is closed.
- A sync batch is atomic for database records and photo tombstones. Binary Storage uploads/downloads and local IndexedDB writes are separate operations; failed uploads may leave unreferenced cloud objects, and failed local photo cleanup is retried on a later sync.
- The migration does not read, modify or upload any device data. It only adds database functions and triggers.

## Security

- Never commit the database password, a service-role key or a secret API key.
- The browser must use only the Supabase publishable key and authenticated user session.
- Keep the Storage bucket private. Do not make it public to work around permission errors.

## Account deletion function deployment

Before deploying `delete-account`, configure the Edge Function secret `ALLOWED_ORIGINS` as a comma-separated list of exact browser origins (scheme and host, with port if applicable; no path or trailing slash). Include every intended production origin. For the current GitHub Pages deployment, set it to `https://ozzkkk.github.io` (without `/Oktanote/`). Set it using `supabase secrets set ALLOWED_ORIGINS="..."`, then deploy with `supabase functions deploy delete-account`. Missing or unlisted origins are rejected, including preflight requests. Configure the secret **before** deploying or account deletion will be unavailable. CORS is not an authentication boundary: the function still requires and verifies the user's JWT. Existing deployments remain unchanged until redeployed.

## Cloud snapshots

Cloud backups require opt-in cloud sync and a matching signed-in account. The app
queues the latest changed state while offline, retries while open, and includes
photos. Manual and automatic snapshots share a seven-snapshot limit. A per-user
lock and one transaction ensure pruning only follows a checksummed insert; reads
verify the checksum. Account deletion cascades to snapshots. Restores use the
existing verified local safety-backup and confirmation flow. Each snapshot is
limited to 20 MiB JSON including base64 photos; failures remain visible and do
not remove older backups. No transfer can be guaranteed while the app is closed.
The snapshot RPCs use SECURITY DEFINER with a fixed search path, validate the
expected user against auth.uid(), and direct table access is revoked.
