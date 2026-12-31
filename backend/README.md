# 樱绊 Backend

Current scope includes registration, email verification, login/logout, password reset by email, account profile media, companion display profiles, private cloud storage for complete companions and AI connections, opt-in server-side proactive messages, private user/AI moments with durable asynchronous interactions, and account-owned remote MCP services. The private vault stores companion names, avatars, covers, prompts, memories, settings and AI API keys encrypted with a server-only AES-256-GCM key. Proactive and moments policies explicitly upload a bounded recent context and keep it encrypted; this does not synchronize complete chat history. Local API keys retain the app's account-scoped encrypted storage. DSH computer connections use the client's native transport directly; see [DSH hosts](../docs/DSH_HOSTS.md). MCP configuration and validation are described in [MCP.md](MCP.md); moments APIs, scheduling, media, idempotency and database checks are described in [private-ai-moments-backend.md](../docs/private-ai-moments-backend.md).

## Run Locally

With Docker Compose:

```powershell
node scripts/init-local.mjs
docker compose up --build
```

The local API listens on 127.0.0.1:8080. Compose stores MySQL data in the stellatalk-mysql volume. Keep the generated .env file private and back it up.

With an existing MySQL 8.4 server, create a database and user, then run:

```powershell
$env:DB_URL = "jdbc:mysql://localhost:3306/stellatalk?useUnicode=true&characterEncoding=UTF-8&serverTimezone=UTC"
$env:DB_USERNAME = "stellatalk"
$env:DB_PASSWORD = "<database-password>"
$env:AUTH_CODE_PEPPER = "<independent random secret of at least 32 bytes>"
$env:VAULT_ENCRYPTION_KEY = "<base64 of 32 random bytes>"
mvn -f backend/pom.xml spring-boot:run
```

Start with a new database. Flyway applies the migrations under src/main/resources/db/migration. Commercial subscription migrations are excluded. Do not point this edition at an existing commercial database.

For manual database/table creation, execute [`db/001_identity.sql`](db/001_identity.sql). Follow [`db/README.md`](db/README.md) for the one-time Flyway V1 baseline required after manually creating all tables.

## Production Settings

Use the `prod` profile, `MAIL_MODE=smtp`, authenticated STARTTLS SMTP credentials, a private `AUTH_CODE_PEPPER` of at least 32 bytes, a separate `VAULT_ENCRYPTION_KEY` (standard Base64 of 32 cryptographically random bytes), non-default database credentials, and an explicit non-local `CORS_ALLOWED_ORIGINS` list. Production startup rejects a missing or malformed vault key and other development defaults. Keep secrets in the deployment secret store, not in source control or `VITE_*` variables. Serve the API behind HTTPS; restrict direct access to its internal HTTP listener.

Release metadata is public. Set `APP_VERSION`, `CLIENT_MIN_VERSION`, `CLIENT_LATEST_VERSION`, `ANDROID_DOWNLOAD_URL`, `RELEASE_NOTES_URL` and `RELEASE_CHANNEL` when publishing a new client; the Android app reads `GET /api/v1/version` on startup and from Settings → 使用与诊断 → 检查更新, then downloads and installs the APK through the native `AppUpdater` plugin (system `DownloadManager` + package installer). `ANDROID_DOWNLOAD_URL` must be a direct HTTPS APK URL. See [`docs/RELEASE.md`](../docs/RELEASE.md).

Rate limits use the client address visible to the servlet container. If HTTPS terminates at a reverse proxy, set `SERVER_FORWARD_HEADERS_STRATEGY=framework` only when that trusted proxy removes caller-supplied forwarding headers and writes its own; otherwise connect the service directly so clients cannot spoof their rate-limit address.

Use the local Compose configuration and console mail adapter only for development.

## API

All endpoints use `/api/v1` and JSON. Successful responses use `{ "data": ... }`; failures use the shared `error.code`, `safeMessage`, `retryable`, `diagnosticId`, and `fieldErrors` shape.

| Method | Path | Authentication | Purpose |
| --- | --- | --- | --- |
| `POST` | `/auth/register` | No | Create an account and send an email code |
| `POST` | `/auth/verify-email` | No | Verify the email with a six-digit code |
| `POST` | `/auth/resend-verification` | No | Request another code, subject to cooldown/limits |
| `POST` | `/auth/forgot-password` | No | Send a password reset code; always returns the same generic 202 |
| `POST` | `/auth/reset-password` | No | Verify the reset code, set a new password and revoke every session |
| `POST` | `/auth/login` | No | Login with username or email and password |
| `POST` | `/auth/logout` | Bearer | Revoke the current access token |
| `GET` | `/me` | Bearer | Read the authenticated user's profile |
| `PATCH` | `/me` | Bearer | Update display name, avatar, cover, bio (signature), locale or time zone |
| `GET` | `/me/companions` | Bearer | List the current account's companion display profiles |
| `PUT` | `/me/companions/{id}` | Bearer | Create or replace one companion display profile |
| `DELETE` | `/me/companions/{id}` | Bearer | Delete the current account's companion display profile (204) |
| `GET` | `/me/vault` | Bearer | Restore the account's private companion/connection records and tombstones |
| `PUT` | `/me/vault/{kind}/{id}` | Bearer | Create/update one encrypted private record using an expected version |
| `DELETE` | `/me/vault/{kind}/{id}?version=N` | Bearer | Delete a private record and return a versioned tombstone |
| `GET` | `/version` | No | Public release metadata for client update checks |
| `GET` | `/me/proactive` | Bearer | Read the current account's proactive policies and last outcomes |
| `PUT` | `/me/proactive/{conversationId}` | Bearer | Versioned opt-in policy and encrypted recent context |
| `POST` | `/me/proactive/{conversationId}/activity` | Bearer | Update last user activity, short busy lease and bounded context |
| `POST` | `/me/proactive/{conversationId}/roll` | Bearer | Make one real guarded random draw, at most once per minute per policy |
| `DELETE` | `/me/proactive/{conversationId}` | Bearer | Remove a policy and invalidate any in-flight generation |
| `GET` | `/me/proactive/inbox` | Bearer | Read up to 100 retained proactive messages, oldest first |
| `POST` | `/me/proactive/inbox/{id}/read` | Bearer | Idempotently mark one account-owned proactive message as read |

Registration example:

```json
{"username":"星语庭User_1","email":"person@example.com","password":"a-long-password-value","displayName":"星语庭"}
```

Usernames contain 3–32 Unicode code points from Han characters, ASCII letters/digits, `_`, `.` and `-`. Spaces, zero-width/control characters, emoji, `@`, paths and other Unicode letters are not allowed. Supplementary-plane Han characters count as one character. The shared backend `UsernamePolicy` is used by both request validation and the registration service; case-insensitive username lookup keeps the existing lowercase normalization without NFKC conversion. The existing MySQL `utf8mb4` username columns need no migration for this change.

Verify example:

```json
{"email":"person@example.com","code":"123456"}
```

Password reset example:

```json
{"email":"person@example.com"}
```

```json
{"email":"person@example.com","code":"123456","newPassword":"a-new-long-password"}
```

Passwords must contain at least 10 Unicode code points and at most 72 UTF-8 bytes. Chinese and other non-ASCII characters count as one character each; the byte limit matches what BCrypt can consume, and longer values are rejected instead of being silently truncated. Registration and reset use the same shared rule. Login accepts a username or email plus password; an oversized password is answered with the same generic credential error.

Login returns a random bearer token and expiration. Only its SHA-256 digest is stored in MySQL. Passwords use BCrypt; verification and reset codes use HMAC-SHA-256 with the server-only pepper. Codes expire in ten minutes, allow five attempts, and are rate-limited by account and source address. Registration, verification, resend, forgot-password, reset-password and login have persistent per-address limits stored in MySQL. A successful reset also verifies the email address, because receiving the code proves mailbox ownership, and revokes all existing sessions. Avatar values use the app's embedded JPEG/PNG/WebP data URL or text avatar format, with a 200 KiB limit.

Login currently uses a username or email plus password. The email code verifies registration or resets a password; it is not a passwordless login code. Email-code login and phone login are planned for later work; this backend does not send or validate SMS codes. The Android client keeps the returned token in the Keystore-backed device credential store, so reopening the app restores the session; browsers keep it in `sessionStorage` for the current tab only.

### Profile Media and Companion Profiles

`GET /me` and the user object returned by login include `cover: string | null`; `bio` remains the signature field (up to 500 characters). `PATCH /me` preserves an omitted or `null` cover, while `"cover": ""` clears it. A cover must be an embedded JPEG/PNG/WebP data URL of at most `2 * 1024 * 1024` characters, including its prefix. The backend checks canonical Base64 and the image signature, and rejects remote URLs, file paths, SVG and text covers. Existing avatar rules remain unchanged: supported embedded images up to 200 KiB, or the existing text-avatar format.

```json
{"bio":"今天也在认真生活","cover":"data:image/png;base64,iVBORw0KGgo="}
```

Companion `PUT` accepts only display data:

```json
{"displayName":"星语伙伴","avatar":"🌟"}
```

The response is `{ "data": { "id": "local-companion-id", "displayName": "星语伙伴", "avatar": "🌟", "createdAt": "...", "updatedAt": "..." } }`; list returns the same records as a `data` array. `PUT` replaces the name and avatar; a `null` or blank avatar clears it. Companion names contain 1–100 Unicode code points after trimming, matching the local persona-name field. IDs contain 1–200 Unicode code points, preserve their case, and reject whitespace, control/format characters, `/`, `\\`, `%`, `?`, `#`, and standalone `.`/`..`. Encode the ID as one URL path segment. Companion avatars use exactly the user avatar validator.

All companion queries and mutations derive the owner from the authenticated principal. The request never supplies an owner; the composite primary key `(owner_id, companion_id)` permits the same local companion ID in different accounts. This display-profile table contains only names and avatars. Full private companion data and connection credentials use the encrypted vault below.

### Private Cloud Vault

Configure `VAULT_ENCRYPTION_KEY` in the backend's process environment or secret store before enabling cloud synchronization. For local development, generate a random key without printing it and retain it in your private configuration:

```powershell
$vaultKeyBytes = New-Object byte[] 32
$rng = [Security.Cryptography.RandomNumberGenerator]::Create()
$rng.GetBytes($vaultKeyBytes)
$rng.Dispose()
$env:VAULT_ENCRYPTION_KEY = [Convert]::ToBase64String($vaultKeyBytes)
[Array]::Clear($vaultKeyBytes, 0, $vaultKeyBytes.Length)
```

Local startup without a key remains available for identity features, but every vault endpoint returns `503 VAULT_UNAVAILABLE`. Production startup fails without a valid key. The Compose API service passes the environment variable through without a built-in key.

The key must remain stable across restarts and replicas. Back it up separately from MySQL under access control. Losing or replacing it makes existing vault records unreadable; the API never falls back to plaintext or overwrites unreadable records during a read. This is server-managed encryption: an authorized restore response contains the original API key over HTTPS, and a server process with the master key can decrypt the data. It is not end-to-end encryption.

`kind` is `persona` or `connection`. IDs follow the companion path-segment rules. `GET` returns `{ "data": [{ "kind": "persona", "id": "local-id", "version": 1, "deleted": false, "data": { ... }, "updatedAt": "..." }] }`. `PUT` accepts `{ "version": 0, "data": { ... } }` for a new record; later updates supply the last returned version. The server increments the version, serializes writes per owner across application instances, and rejects stale writes with `409 VAULT_CONFLICT`. `DELETE` requires the expected version and returns a record with `deleted: true`, `data: null` and an incremented version. Tombstones prevent a stale device from recreating deleted content with an old version.

Persona data uses the local persona schema (`id`, `name`, `avatar`, `description`, `systemPrompt`, optional `memory`, `connectionId`, `model`, `temperature`, `maxOutputTokens`, `memoryEnabled`, optional `voice`, `createdAt`, `updatedAt`). Connection data uses the local connection schema with `apiKey` (optional, at most 16,384 characters) in place of the device-specific `apiKeyRef`. The server rejects unknown fields, unsafe image/URL formats, oversized memories/prompts and invalid types. An update replaces the complete data object, so clients must retain an existing key when modifying a connection's other fields.

All vault storage is ciphertext; each write uses a random 96-bit GCM IV with 128-bit authentication tag. The authenticated context binds owner, kind, entry ID and version, preventing ciphertext swaps between accounts/records. The database stores only encrypted payload, owner, kind, ID, version, tombstone and update time. Ownership always comes from the authenticated principal, and queries include that owner. Response and request DTO string representations redact private payloads; errors contain no submitted secrets. Vault responses set `Cache-Control: no-store` and `Pragma: no-cache`. Do not enable request/response body logging or reverse-proxy caching for these routes.

Default limits are 500 records per account (including tombstones), 128 MiB of Base64 ciphertext per account, 40 MiB per persona JSON upload and 2 MiB per connection JSON upload, including chunked requests. Persona writes now strip device-only `mediaLibrary`, `mediaPackId` and `mediaPackIds`; personal libraries, tags and role bindings stay on the device and in device backups. Existing encrypted records remain readable for client migration, but later writes do not save those media fields again. The historical V13 LONGTEXT column and compatibility request limits remain unchanged. Read/write rate limits remain 60/600 per minute per source address. Server-only `VAULT_MAX_ENTRIES`, `VAULT_MAX_STORED_BYTES` and `VAULT_MAX_REQUEST_BYTES` configure the size limits; persona requests cannot exceed 40 MiB and connection requests cannot exceed 2 MiB. Keep lower reverse-proxy limits on other routes and allow 40 MiB only for `/api/v1/me/vault/persona/`. Never edit applied migration history. Preserve HTTPS and existing forwarded-header precautions. Deleted content is erased from the live table; database backup retention is an operator responsibility.

### Administrator Media Library

Flyway V16 adds `administrator_media` (metadata and bounded image BLOBs) and catalog lock rows. It does not upload or publish the files in this checkout. The existing `/api/v1/admin/**` authorization applies: an authenticated administrator and valid `X-Admin-Grant` are both required. Mutation actors are derived from the authenticated principal.

| Method | `/api/v1/admin/media` suffix | Purpose |
| --- | --- | --- |
| GET | `?packId=&kind=&status=&q=&page=0&size=24` | Paginated administrator entries; search name, category and tags |
| GET | `/packs` | All fourteen roles with read-only disk `imageCount` and `stickerCount` |
| GET | `/{id}` | Administrator entry metadata |
| GET | `/{id}/content` | Private preview as `{data:{dataUrl}}`, including drafts |
| POST | (none) | Create a draft |
| PUT | `/{id}` | Edit a draft or withdrawn entry |
| POST | `/{id}/publish` | Publish a draft or withdrawn entry |
| POST | `/{id}/withdraw` | Withdraw a published entry |
| DELETE | `/{id}?revision=N` | Delete a draft or withdrawn entry and its BLOB |

Create/edit JSON uses `packId`, `kind` (`image` or `sticker`), `name` (1–100 characters), `category` (1–40), `tags` (1–24 nonempty strings, each at most 40) and an embedded `dataUrl`. Editing can omit `dataUrl` to keep the original image. Edit requests also supply `revision`; publish/withdraw accept `{revision}`. Stale or missing revisions return `409 MEDIA_CONFLICT`. Published entries must be withdrawn before editing/deleting. Duplicate SHA-256 within the same role and kind returns `409 MEDIA_DUPLICATE`.

Only PNG, JPEG and static WebP are accepted, with a 140 KiB binary limit, 4096 pixels per side and at most 16 million pixels. PNG/JPEG are decoded with ImageIO; WebP uses strict RIFF/chunk, frame header and dimensions checks without an optional native codec. These are file integrity checks, not visual quality approval. JSON bodies are bounded to 208 KiB before parsing, including chunked requests. Administrator reads/writes are rate-limited to 180/60 per minute per source address and use `Cache-Control: no-store`.

`GET /media-packs/manifest.json` merges the existing `MEDIA_PACK_DIRECTORY/manifest.json` with published administrator entries. Missing disk manifests are allowed for a fresh installation; malformed existing manifests fail closed. Original files, metadata and group entries remain read-only; generation scripts cannot overwrite database entries. Each public role pack remains capped at 400 total disk plus administrator entries, the combined public manifest at 2 MiB, and each role at 400 administrator records including drafts. A global database lock serializes publication limits across backend instances. Public images use `/media-packs/<role>/(images|stickers)/admin-<uuid>.<png|jpg|webp>?v=<12-character-sha256>`, compatible with the client catalog validator. Draft and withdrawn images are not served through that public route. Manifest and administrator images revalidate caches on reuse; withdrawing an image cannot recall a copy already downloaded by a client. Back up these new tables with the application database; no separate writable public directory is required.

The private server-side moments generator currently reads legacy encrypted personal media or explicitly configured MCP services. Device-only role bindings are not synchronized, so this administrator catalog does not by itself enable automatic role-pack selection for offline server-generated moments.

## Proactive Messages (摇骰子)

The client defaults this feature to **off**. Enabling a private conversation first requires its complete companion and enabled AI connection to exist in the authenticated account's encrypted vault, including a readable API key. The policy owns a stable local conversation ID. Automatic generation runs on the backend even while the page is closed; delivery to an offline device still depends on that device's notification transport and operating system. The HTTP inbox is durable polling, not a claim that FCM/APNs remote push is configured.

Example policy (all timestamps are epoch milliseconds):

```json
{
  "version": 0,
  "personaId": "companion-id",
  "conversationTitle": "我的伙伴",
  "enabled": true,
  "intervalMinutes": 30,
  "probabilityPercent": 20,
  "idleMinutes": 30,
  "cooldownMinutes": 120,
  "dailyLimit": 3,
  "timezone": "Asia/Shanghai",
  "quietStart": "23:00",
  "quietEnd": "08:00",
  "notificationsEnabled": true,
  "context": [{"role":"user","content":"想找时间出去散步。","createdAt":1794225600000}],
  "lastUserMessageAt": 1794225600000
}
```

`version: 0` creates a policy; subsequent `PUT` requests must supply its returned version. Stale writes return `409 PROACTIVE_CONFLICT`. There are at most 20 policies per account and at most one rule per companion, including disabled rules, so device-local conversation IDs cannot cause duplicate proactive generations. A second rule for the same companion returns the same conflict code with an instruction to edit its existing rule. `intervalMinutes` is 15–1440, base probability 1–100%, idle time 5–1440 minutes, cooldown 15–10080 minutes, daily limit 1–10. The IANA time zone controls quiet hours and daily reset. Quiet hours include their start and exclude their end; crossing midnight is supported, and equal endpoints disable quiet hours.

Every eligible check draws an integer uniformly from 1 through 100. A result at or below the effective probability is a hit. Every genuine **miss increases the next check's probability by 10 percentage points**, capped at 100%. Successful publication resets it to the configured base. Quiet/busy/not-idle/cooldown/daily-limit/unread skips and provider failures do not increase the miss streak; a failed generation preserves the previous streak. Changing the base probability or re-enabling a disabled policy resets the streak. Returned `currentProbabilityPercent` is the **next** draw's threshold; `lastProbabilityPercent` is the last draw's threshold (0 when the latest check made no draw), and `consecutiveMisses` is the retained streak. These counters are stored inside the encrypted policy payload.

The scheduler scans every 30 seconds (`PROACTIVE_SCAN_DELAY_MS`) and schedules each next check from the current check, without replaying missed intervals after downtime. Checks first enforce enabled state, local quiet hours, an active chat's busy lease, idle duration since the latest user message, successful-send cooldown, the local daily limit, and no unread proactive message for the same conversation. A skipped check does not call the model. Manual `/roll` bypasses only the next-check clock; it keeps every other guard and the one-minute rate limit. Stable outcomes are `disabled`, `quiet_hours`, `busy`, `not_idle`, `cooldown`, `daily_limit`, `unread`, `miss`, `generating`, `generated`, `failed`.

`POST /activity` accepts `{lastUserMessageAt, busyUntil, context}`. Recent context contains at most 12 user/assistant text messages, at most 4,000 UTF-16 characters each and 16,000 total; system roles are rejected. Future user/context times are clamped to server time, and busy leases are capped at ten minutes. Older activity cannot move last-user time backwards or replace newer context. Real content/activity changes or a newly busy conversation invalidate in-flight results; identical heartbeats are no-ops, and renewing an existing busy lease preserves the last draw and outcome. Generation does not create a fake user chat message: the adapter uses a clearly marked internal event solely for provider protocol compatibility and emits only the assistant reply.

Provider requests run outside database transactions on a bounded two-thread worker. Claims, quotas and publication lock the owner row, so multiple backend replicas cannot generate the same eligible check simultaneously. A two-minute claim expires after crashes; the next check does not immediately retry the same generation. Publication rechecks the configuration version, activity revision, enabled state, lease and all send guards. A deleted/disabled policy or newly active conversation cannot receive an old in-flight result. Provider failures are not retried in a burst and do not consume the successful-message daily budget.

Supported protocols are OpenAI-compatible chat completions, Anthropic messages and Gemini generateContent, using non-streaming responses. Requests have a maximum 60-second total timeout, 128 KiB response ceiling and 4,000-code-point output ceiling. The system prompt includes the current server time in the configured user zone, the latest reliable user-message time and elapsed time, plus guidance against outdated greetings, invented real-world activity, repeated clock announcements and guilt-inducing reminders.

For server-side requests, only HTTPS on port 443 with no credentials, query or fragment is accepted. Exact hostnames must appear in the server-only comma-separated `PROACTIVE_ALLOWED_HOSTS`. Defaults: `api.openai.com,api.anthropic.com,generativelanguage.googleapis.com,openrouter.ai,api.deepseek.com,api.moonshot.cn,api.siliconflow.cn`. Local/private/reserved DNS addresses are rejected and HTTP redirects are never followed. Client-local HTTP connections cannot be used by this worker. Administrators must explicitly add a trusted custom API hostname and permit it through the server's network egress controls. Missing connection/key/host permissions produce a safe configuration error; raw upstream bodies, URLs with keys and credentials never enter API error messages.

Policy/context and inbox message payloads use the same server-only AES-256-GCM key as the vault, with owner/kind/ID/version-bound authenticated data. All proactive endpoints are authenticated, account-scoped and `Cache-Control: no-store`. Request bodies are bounded to 128 KiB before JSON parsing. The policy GET omits context, while inbox GET returns the account's retained messages. Each inbox ID is stable for idempotent import on every device; reading the inbox does not globally acknowledge or remove a message. `/read` affects unread suppression but leaves the message available to other devices. At most 100 inbox messages are retained per account; only already-read oldest rows may be evicted for new deliveries, and unread rows are never silently dropped.

Deployment requires publishing the backend containing Flyway V5 and retaining the existing vault master key. Restarting the old backend or shipping the frontend alone cannot enable server generation. No production deployment, migration execution or real-model paid request is performed by the unit test commands below.

## Announcements

Authenticated accounts can read `GET /api/v1/announcements?page=0&size=20` and `GET /api/v1/announcements/{id}`. The list envelope contains `items`, `total`, `page`, `size`, `totalPages` and the account's total `unreadCount` across all pages. Only currently published announcements are visible. Reading a list or detail does not automatically acknowledge it; the client sends `POST /api/v1/announcements/{id}/read` with `{ "publicationVersion": 1 }` from the rendered announcement after showing its content, or `POST /api/v1/announcements/read-all` for an explicit bulk action. Both return `204` and are idempotent. A stale version returns `409 ANNOUNCEMENT_UPDATED` without marking the new publication read. The read endpoint also accepts no body for older clients; new clients must send the revision to prevent this race. The account comes only from the verified session, never a supplied user ID.

The same list response includes `dailyAnnouncement`: the latest published announcement with `dailyReminder: true`, or `null` when none is published. This field is independent of the requested page and remains available after the account has read it; its `readAt` still reflects the account's receipt. The ordinary `items` retain their publication order. Withdrawing the announcement removes it from daily selection, falling back to an older published daily announcement if one exists. The client controls its once-per-day display; the server does not create or publish an announcement automatically.

The management endpoints require the existing administrator session and `X-Admin-Grant`:

| Method | Endpoint | Action |
| --- | --- | --- |
| GET | `/api/v1/admin/announcements?page=0&size=20` | Paginated drafts and published announcements |
| POST | `/api/v1/admin/announcements` | Create a draft (`201`) |
| PUT | `/api/v1/admin/announcements/{id}` | Edit a draft |
| POST | `/api/v1/admin/announcements/{id}/publish` | Publish a draft |
| POST | `/api/v1/admin/announcements/{id}/withdraw` | Withdraw a published announcement |

Create/edit JSON contains `title` (1–100 characters), `content` (1–10,000 characters), `level` (`info` or `important`), and optional `actionLabel` (up to 30 characters) with `actionUrl` (up to 2,048 characters). The label and URL must be supplied together or both left blank. Links must use HTTPS, have a valid host and contain no embedded credentials or control characters. Text remains plain text; clients must render it as text, without HTML or Markdown execution. Pagination is bounded to 1–100 items and page 0–100,000.

Two optional booleans, `dailyReminder` and `sponsorship`, both default to `false` for existing clients and records. They are stored with the draft and returned in both administrator and account announcement views. `sponsorship` tells the client to display its sponsorship codes; it is independent of daily reminder selection.

Published content must be withdrawn before editing (`409 ANNOUNCEMENT_PUBLISHED` otherwise). Publishing or withdrawing an already matching state is idempotent. A fresh publication updates `publishedAt` and increments a database publication revision; old receipts no longer count as read, including republishing in the same millisecond. The shared announcement is stored once; receipt rows are created only for accounts that acknowledge it. Admin mutations record their actor and update time. All announcement responses disable caching. Polling these endpoints does not provide operating-system remote push while the application is closed.

Deploy the backend with `V10__announcements.sql` and `V15__daily_announcements_and_sponsorship.sql` applied before enabling clients that use these fields. Do not alter existing Flyway migrations or mark migrations applied without actually updating the schema. Tests: `mvn -f backend/pom.xml -Dtest=AnnouncementServiceTest,AnnouncementControllerTest test`.

`powershell -NoProfile -ExecutionPolicy Bypass -File backend/scripts/test-announcements-mysql.ps1` runs opt-in integration tests on a separate, disposable local MySQL instance. The script starts the installed MySQL binaries with `--no-defaults`, a fresh `.cache` data directory and a random loopback port, verifies that directory before creating a test schema, and stops its own instance afterward. It never uses the existing application's database credentials or port. Pass `-MysqlDirectory` for another local MySQL installation. Disposable data and test logs remain in the ignored cache directory; ordinary unit-test runs skip this opt-in integration class.

## Checks

```powershell
mvn -f backend/pom.xml test
mvn -f backend/pom.xml package
```
