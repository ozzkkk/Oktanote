# Oktanote Supabase database and optional sync

## Database setup

1. Open the Supabase Dashboard and select the `Oktanote-Cloud` project.
2. Open **SQL Editor** and choose **New query**.
3. Copy the complete contents of `migrations/20261130000100_create_user_sync_schema.sql`.
4. Review the script and click **Run**.

The migration creates:
- `public.user_records`: per-user JSON records for vehicles, refuels, expenses, trips, reminders, recurring entries and the budgets/active-vehicle snapshot.
- `public.user_photos`: per-user photo metadata.
- `oktanote-private`: private Storage bucket (15 MiB maximum; JPEG, PNG, WebP and AVIF).

RLS policies scope table access to `auth.uid()`. Storage policies require the first object-path segment to equal the authenticated user's UUID.

## App sync behavior (v12.9.28)

- Sync is **off by default**. Opening or signing into an account does not upload local data.
- The user must open the account panel and explicitly enable cloud sync. Once enabled and signed in, sync runs on app startup and on the in-app exit action; users may also start it manually. Page closing triggers a best-effort sync, which browsers may interrupt.
- Before each sync attempt, Oktanote creates a local safety backup including photos. The backup payload is schema-validated and stored with a SHA-256 checksum; checksum is verified before restoring. Older local backups without checksums remain restorable after schema validation. A safety backup with a photo-read warning blocks sync and restore.
- Records are reconciled by collection and record ID against a per-user, per-device baseline.
- If both the device and cloud changed the same record differently, the operation stops before record writes and saves a per-account conflict snapshot on that device. The account panel displays both JSON versions; the user chooses the local or cloud copy for each conflict before retrying. Choices are tied to a fingerprint of the exact compared versions and are discarded if either side changes.
- Records and photo files are scoped to the signed-in user. The browser uses only the publishable key and the authenticated session.
- Turning sync off does not delete cloud records or local data.

## Current scope / limitations

- The current version transfers vehicles, refuels, expenses, trips, reminders, recurring entries, budgets and photo files.
- Conflict resolution supports choosing the device copy or cloud copy per conflicting record. It does not automatically merge individual fields; review both versions before choosing. Never reset local data to bypass a conflict.
- Photo additions/downloads are synchronized. Existing cloud photos are compared using SHA-256; a different file with the same photo ID is rejected instead of overwritten. Photo deletion tombstones propagate deletions between devices. There is no guaranteed sync while the app is closed.
- A sync interrupted after some cloud writes can be safely retried; the next attempt re-reads cloud records and checks them against the saved baseline.
- The migration does not read, modify or upload any device data.

## Security

- Never commit the database password, a service-role key or a secret API key.
- The browser must use only the Supabase publishable key and authenticated user session.
- Keep the Storage bucket private. Do not make it public to work around permission errors.

## Account deletion function deployment

Before deploying `delete-account`, configure the Edge Function secret `ALLOWED_ORIGINS` as a comma-separated list of exact browser origins (scheme and host, with port if applicable; no path or trailing slash). Include every intended production origin. For the current GitHub Pages deployment, set it to `https://ozzkkk.github.io` (without `/Oktanote/`). Set it using `supabase secrets set ALLOWED_ORIGINS="..."`, then deploy with `supabase functions deploy delete-account`. Missing or unlisted origins are rejected, including preflight requests. Configure the secret **before** deploying or account deletion will be unavailable. CORS is not an authentication boundary: the function still requires and verifies the user's JWT. Existing deployments remain unchanged until redeployed.
