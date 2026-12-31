# StellaTalk Backend Identity Contract

This is the first cloud-backend phase for the account foundation referenced by the bridge-first fusion plan. It establishes a stable account ID for later `owner_id` relationships. It does not replace computer pairing, device certificates, per-task approval, or device-scoped bridge access.

## Account Rules

- A user registers with a unique username, email address and password. Username and email comparisons are case-insensitive.
- A username is 3–32 Unicode code points and may contain Han characters, ASCII letters/digits, `_`, `.` and `-`. Spaces, control/zero-width characters, emoji, `@`, paths and other Unicode letters are rejected. Supplementary-plane Han characters count as one code point. Registration uses the same `UsernamePolicy` for the DTO pattern and service validation. The existing trim/lowercase lookup behavior is retained; no NFKC or other Unicode normalization is added.
- The password is BCrypt-hashed. The API never returns the hash or the submitted password.
- Registration sends a six-digit email code. The code expires after ten minutes, allows five guesses, and a resend is limited to one per minute and five per hour per account.
- A code is stored as an HMAC-SHA-256 digest keyed by the server-only `AUTH_CODE_PEPPER`; it is single-use. Login is blocked until `email_verified_at` is set.
- Registration, code verification, resend and login also use database-backed per-source-address windows. Verification resends additionally use per-account cooldown and hourly limits.
- Login accepts a username or email and returns a 256-bit random bearer token with a 30-day expiry. MySQL stores only its SHA-256 digest. Logout revokes that session.
- The current login method requires a password, and the email code only verifies registration. Passwordless email-code login and phone login are future plans; no SMS sending or verification is implemented.
- All `/me` reads and writes derive the account ID from the authenticated bearer session. The caller cannot choose a `userId`.
- The profile includes display name, avatar, profile cover, bio (personal signature, up to 500 UTF-16 characters), locale and IANA time zone. Avatar input accepts the existing app format: up to 200 KiB of validated JPEG/PNG/WebP data URL or up to 1,000 characters of plain text/emoji. Remote URLs, paths and SVG are rejected.
- Auth identity and profile records are separate from local chat data, AI provider secrets, computer pairing credentials and task approvals.

## Endpoints

| Method | Path | Result |
| --- | --- | --- |
| `POST` | `/api/v1/auth/register` | `202` on success; `409 USERNAME_TAKEN` / `EMAIL_TAKEN` when the username or email is already registered |
| `POST` | `/api/v1/auth/verify-email` | `200`; verifies a current code |
| `POST` | `/api/v1/auth/resend-verification` | `202`; generic response and account limits |
| `POST` | `/api/v1/auth/login` | `200`; access token, expiry and profile |
| `POST` | `/api/v1/auth/logout` | `204`; revokes the current token |
| `GET` | `/api/v1/me` | `200`; profile for the current account |
| `PATCH` | `/api/v1/me` | `200`; updates provided profile fields |
| `GET` | `/api/v1/me/companions` | `200`; current account's companion display profiles |
| `PUT` | `/api/v1/me/companions/{id}` | `200`; saves companion display name and avatar |
| `DELETE` | `/api/v1/me/companions/{id}` | `204`; deletes companion display profile |

Successful JSON responses are wrapped in `{ "data": ... }`. Errors include a machine-readable code, safe message, retryability and diagnostic ID. Login failures do not distinguish a missing account from an incorrect password.

## MySQL Schema

Flyway migration `backend/src/main/resources/db/migration/V1__identity.sql` creates:

For manual setup, `backend/db/001_identity.sql` creates the database and the same tables; `backend/db/README.md` documents how to adopt that schema as Flyway V1 on first startup.

- `users`: stable UUID string, username/email and normalized unique values, BCrypt hash, verification status and timestamps.
- `user_profiles`: display name, avatar, bio, locale and time zone; V2 adds `cover`.
- `email_verification_codes`: HMAC digest, attempt count, expiry and consumption time.
- `auth_sessions`: token digest, expiry and revocation time.
- `auth_rate_limits`: HMAC-keyed per-source windows; expired buckets are removed periodically.

All tables use InnoDB and `utf8mb4`. The backend uses MySQL 8.4 for local Compose and production setup. Flyway owns schema changes; Hibernate runs with `ddl-auto=validate`.

The existing `VARCHAR(32)` username columns and `utf8mb4` encoding already support Han usernames, so this username-policy change does not alter the schema or the applied V1 migration.

### Profile Media Migration (V2)

`V2__profile_media_and_companions.sql` adds nullable `user_profiles.cover` (`MEDIUMTEXT`) and creates `user_companion_profiles`. Flyway applies this migration at normal startup; never edit V1 or manually rerun V2 against a Flyway-managed database. The companion primary key is `(owner_id, companion_id)`, with a foreign key to `users.id`; companion IDs use case-sensitive `utf8mb4_bin` collation.

Images are currently embedded JPEG/PNG/WebP data URLs stored in MySQL, rather than files referenced by untrusted URLs. Avatars are limited to 200 KiB of serialized input; covers to 2 MiB of serialized input. Covers require canonical Base64 and an image header matching the declared MIME type. An omitted or `null` field in `PATCH /me` preserves that value; an empty string clears the image.

Frontend profile settings map `userName`, `userAvatar`, `userSignature`, `userCover` to `displayName`, `avatar`, `bio`, `cover`. Authenticated edits PATCH the server first and cache profile data under `account:profile:<userId>`. Login/session restore uses the server profile, without uploading the old device-wide profile. Theme, layout and other device preferences remain local. Late responses after logout or account change are rejected.

Explicit companion saves PUT only `{displayName, avatar}`; deletion also removes the current account's display record. Existing companions are not automatically uploaded on login. Companion prompts, memories, models, connection IDs and chats remain local; this is not complete companion synchronization. The GET endpoint makes saved display records available to future account-level companion synchronization.

## API Key Storage Boundary

AI provider API keys are not accepted by the profile APIs and are not stored in MySQL in this phase. The existing credential vault uses AES-256-GCM: WebCrypto with a non-extractable device key in IndexedDB on the web, and Android Keystore with ciphertext in app-private preferences on Android. Each encrypted record uses a random IV and authenticated data tied to its credential reference. Backups exclude the credential table and device encryption key.

Passwords use a one-way password hash; a provider key must be recoverable for requests, so it uses authenticated encryption. Base64 encoding is not encryption. The current vault belongs to the device, not a separate cloud account. Signing out locks its in-memory values; signing in does not provide separate credential ownership or move keys to another device. In a browser, same-origin malicious JavaScript could still request decryption: a non-extractable key alone does not prevent XSS.

If server-side provider execution is added later, use an independently managed KMS/secret-store key, separate from the ciphertext database, with owner checks, rotation and redacted logs. Do not reuse the database password or email-code pepper as the encryption key. See OWASP Cryptographic Storage / Secrets Management Cheat Sheets and Android Keystore documentation for the underlying guidance.

## Local and Production Mail

The local Spring profile prints verification codes to the API process log to support development without a mail provider. The production profile has no console adapter and must use `MAIL_MODE=smtp` with SMTP credentials. Production also requires a private `AUTH_CODE_PEPPER` of at least 32 bytes. Never use the development defaults in a deployed environment.

## Follow-on Ownership

Later business tables should carry `owner_id` referencing `users.id`. APIs derive `owner_id` from the authenticated session and validate cross-table references against that same owner. Existing local data must be moved only through a separately designed, explicit import flow; signing in does not upload IndexedDB content.
