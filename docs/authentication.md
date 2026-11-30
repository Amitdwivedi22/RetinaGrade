# Account authentication

RetinaGrade registers users, signs them in, saves account profiles, changes passwords, and revokes individual or all account sessions using the existing SQLite database. No new schema migration is required: the existing User and Session fields support these operations.

## Local setup

Use the Node/npm requirements in [backend setup](backend-setup.md). From the project root:

```bash
npm ci
npm run backend:setup
npm run db:validate
npm run db:status
npm run dev
```

New setups copy these settings from `.env.example`:

```dotenv
DATABASE_URL="file:./.data/retinagrade.db"
PRIVATE_UPLOAD_DIR="./.data/uploads"
APP_ORIGIN="http://localhost:3000"
```

Existing environment files are preserved. When upgrading, add `APP_ORIGIN` to `.env` if missing, or pass it for the development process:

```bash
APP_ORIGIN=http://localhost:3000 npm run dev
```

Open exactly that origin. `http://127.0.0.1:3000`, another port, and a LAN hostname are different origins and require the corresponding `APP_ORIGIN` value. Production requires an HTTPS origin. Invalid/missing origin configuration makes authentication return a sanitized 503; it does not disable CSRF checks or fall back to trusting a request Host header. None of the backend settings should use the `NEXT_PUBLIC_` prefix. Real environment files, database files/sidecars, and private uploads remain ignored by Git.

## Account and demo boundaries

- `/login` and `/register` submit real requests. Registration requires display name, email, and a 15–128 character password; spaces are preserved and passphrases are supported. Confirmation is checked in the registration form and is omitted from the API body. Successful registration signs in immediately, and successful login opens `/dashboard` through a full navigation.
- `/dashboard`, `/history`, `/new-analysis`, `/model-information`, `/settings`, and `/analyses/[id]` require a valid session on the server. Both the workspace shell and each page's protected content verify authentication. Image and analysis APIs additionally authenticate independently. Account records remain separate from demo data; owned detail records load and unknown/foreign details use not-found feedback. Model inference remains unavailable. See [private image and analysis behavior](private-images.md).
- `/settings` renders the database profile and saves display name and organization. Email is read-only. Reset restores the last saved values after confirmation. Save feedback appears only after the update response confirms the persisted user; failures preserve the visible draft, and an expired session offers a sign-in link.
- Account security in `/settings` requires the current password and exact new-password confirmation. Password fields clear after confirmed success. Changing the password keeps this browser signed in with a fresh session and revokes all previous sessions. **Sign out everywhere** asks for confirmation, ends every current account session including this browser, and navigates fully to `/login` after success. The demo settings do not expose account security actions.
- `/demo` redirects to `/demo/dashboard`. All existing fictional examples, filters, result details, browser image preview, and local-only profile presentation are under `/demo/...`. They remain public, never create a session, and never read or update the visitor's account. Sample-result links explicitly enter this separate demo.
- Logout revokes the presented database session and clears the cookie, then performs a full navigation to `/login`. Expired/revoked tokens remain unusable even if a caller manually replays an old Cookie header.

The authentication data-access layer uses request-scoped React cache to deduplicate reads within one server render. Session validity is never placed in a global or Next.js `use cache` scope. Session reads are behind Suspense boundaries as required by this installed Next.js version's Cache Components behavior. API routes independently read and authenticate their own cookies; they never rely on a layout or browser state.

## HTTP API

Every response, including errors, uses `Cache-Control: private, no-store`. A safe user contains only `id`, `email`, `displayName`, and nullable `organization`.

| Endpoint | JSON input | Result |
| --- | --- | --- |
| `POST /api/auth/register` | `{displayName,email,password}` | 201 `{user}` and session cookie; generic 409 for a conflicting account. User and session creation is atomic. |
| `POST /api/auth/login` | `{email,password}` | 200 `{user}` and a new session cookie; identical 401 error for unknown email, incorrect password, or an older user without a password hash. |
| `POST /api/auth/logout` | `{}` | 204 after session revocation and cookie clearing. Repeating logout, or logging out without a valid token, is safe. |
| `POST /api/auth/change-password` | `{currentPassword,newPassword}`; valid session | 200 `{user}` and replacement session cookie. Atomically changes the password, revokes all previous sessions, and creates the replacement session. |
| `POST /api/auth/logout-all` | `{}`; valid session | 204 after transactionally revoking every unrevoked session for this account and clearing the cookie. Other accounts remain signed in. |
| `GET /api/auth/me` | none | 200 `{user}` or 401. Invalid/expired cookies are cleared where possible. |
| `PATCH /api/account/profile` | Nonempty partial `{displayName?,organization?}` | 200 `{user}` after updating the independently authenticated user. Email, user/owner IDs, credential fields, and unknown keys are rejected. |

Email is trimmed, lowercased, and limited to 254 characters. Display name is trimmed, required, and limited to 80 characters. Organization is trimmed and limited to 120 characters; an empty value becomes null. Zod validates strict object shapes. Login checks password presence and the upper length bound, allowing verification of an existing hash without imposing the current registration minimum again.

Password change accepts a 1–128 character current password and a different 15–128 character new password. Whitespace is preserved. Confirmation is checked only by the form and is not sent to the API. An incorrect current password returns 400 `INVALID_CURRENT_PASSWORD`, preserving existing credentials, sessions, and the cookie. A concurrent password change returns 409 `AUTH_STATE_CHANGED` without clearing a newer cookie. Missing, expired, or revoked sessions return 401. Password reset remains unavailable.

Errors use `{error:{code,message,fieldErrors?,requestId}}`. Validation returns 400, invalid authentication 401, CSRF rejection 403, oversized bodies 413, non-JSON mutations 415, rate limits 429 with `Retry-After`, and unavailable services 503. No response body contains a password hash, token hash, session token, database connection value, or raw exception. Profile mutations recheck session validity in their database transaction, including concurrent logout.

## Passwords, sessions, and CSRF

Passwords use asynchronous Node `crypto.scrypt`: `N=131072`, `r=8`, `p=1`, a random 16-byte salt, and a 64-byte derived key, with a 256 MiB `maxmem` allowance. The encoded database value records the algorithm/version, parameters, salt, and digest. Verification uses a timing-safe comparison; missing or malformed hashes perform equivalent dummy work and still fail. At most two hashing operations execute concurrently; overload returns a sanitized 503 with a short retry delay. These parameters follow the [OWASP password-storage guidance](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html).

Session tokens come from 32 CSPRNG bytes encoded as base64url. Only SHA-256 token hashes are stored in Session rows. Raw tokens are transmitted in the HttpOnly cookie and are never returned in JSON, placed in page props, logged, or stored in localStorage/sessionStorage. Registration/login issue fresh tokens and revoke a session presented by the same browser; other device sessions remain valid.

Login rechecks the verified password hash inside the session-creation transaction, so verification of an old password cannot issue a session after a committed password change. Password change performs current-password verification and new hashing outside the write transaction, then rechecks both session validity and the original hash inside it. Updating the hash, revoking prior sessions, and creating the replacement session commit together; any failure rolls them all back. Logout or expiry during password work prevents the change. Logout-all revokes sessions present at its transaction commit; a subsequent successful credential login can create a new session.

Session expiry is a fixed eight hours, enforced using the database `expiresAt` and `revokedAt` values on every authenticated request. There is no sliding renewal or idle timeout. Cookies use `HttpOnly`, `SameSite=Lax`, `Path=/`, matching `Max-Age`/`Expires`, and no Domain. HTTPS uses the Secure `__Host-retinagrade_session` cookie; local development HTTP uses the host-only `retinagrade_session` cookie. Production requires HTTPS and cannot opt out of Secure cookies. Logout clears the same cookie attributes and records revocation before returning success. See [OWASP session guidance](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html).

All six account mutations—including registration, login, password change, and logout-all—require:

```http
Origin: http://localhost:3000
Content-Type: application/json
X-CSRF-Protection: 1
```

Origin must exactly match configured `APP_ORIGIN`; missing, `null`, sibling-domain, and cross-origin values fail closed. Fetch Metadata, when supplied, must indicate same-origin or none. Host and forwarding headers are not used as an origin authority. JSON bodies are stream-bounded to 16 KiB rather than relying only on Content-Length. No cross-origin CORS access is enabled. This uses the [custom-header and origin-validation CSRF defenses](https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html), layered with SameSite cookies. API clients must send these headers too.

Application logs emit structured, allowlisted event codes and request IDs for unexpected failures; see [API conventions](api-conventions.md). They omit request bodies, emails, profile fields, passwords, cookies, session tokens/hashes, database URLs, and raw exception objects. Protected-page errors are also sanitized before reaching framework error handling.

## Local limits and verification commands

Authentication throttling is process-local: registration allows 10 attempts per 15 minutes globally; login allows 60 globally and 10 per normalized email per 15 minutes. Password change allows five attempts per account and 30 globally per 15 minutes. Logout-all allows ten attempts per account per 15 minutes. Both successful and failed attempts count after the relevant CSRF/session checks. Email and account keys are hashed; account limits span session tokens, so rotation or another device cannot bypass them. Expired entries are pruned, and the map is capped at 1,000 entries. New keys are rejected when full rather than evicting active limits. Client-supplied forwarding/IP headers cannot select a fresh bucket. Throttled requests return 429 with `Retry-After`; ordinary logout remains available without an added throttle.

These limits reset on process restart, are not shared between workers or hosts, and can throttle unrelated users through the global limits. They provide basic local protection; they are not a distributed production abuse-control system. No Redis, cloud service, or other infrastructure is added.

```bash
npm run lint
npm run typecheck
npm test
npm run test:auth:http
npm run build
```

Backend tests migrate temporary SQLite databases and cover salted hashes, missing/corrupt password hashes, token storage, duplicate/racing registration, cookie flags, login, expiry boundaries, logout/replay, CSRF checks, account isolation, input bounds, throttling, hashing concurrency, and sanitized errors. Existing frontend tests cover connected form requests, validation, accessible markup, independent demo routes, local preview lifecycle, and profile presentation.

`test:auth:http` starts its own Next.js development server at `http://127.0.0.1:3107`, uses an isolated generated build directory and TypeScript configuration under `.next`, and migrates a disposable database under the system temporary directory. It does not use the development database or interrupt a developer server holding the normal project lock. The script stops its own server and removes its own data/build files afterward. To select another free port:

```bash
AUTH_TEST_PORT=3108 npm run test:auth:http
```

This phase includes no email ownership verification/change, password reset, email delivery, MFA, remembered-device controls, or automated expired-session cleanup. Users with null legacy password hashes cannot sign in. Existing image ingestion and account analyses are preserved; inference and deployment infrastructure remain out of scope.

## Authentication completion verification (25 October 2026)

- Lint, TypeScript, all seven frontend test files, Prisma validation, and migration status passed. Both existing migrations remain applied; no migration or database reset was needed.
- All 57 backend tests passed with elevated permissions after sandboxed migration subprocesses failed. Coverage includes normalized duplicate/racing registration, hashing, expiry/revocation/replay, independent route authorization, password change, old-password rejection, replacement cookie, logout-all, other-account isolation, strict bodies, CSRF, and account/global throttles. Deterministic tests cover stale login verification, simultaneous password changes, logout/expiry during hashing, and full rollback if replacement-session creation fails.
- Frontend tests check exact confirmation, preserved whitespace, request bodies, validated field feedback/request IDs, failure handling, and labeled controls disabled before hydration. Browser form submission, focus behavior, password-manager interaction, and visual layout have not been exercised in this completion pass.
- The isolated `npm run test:auth:http` suite passed with elevated permissions, including password change, replacement-cookie validity, old-password rejection, other-session revocation, logout-all, protected-page rejection, and independent account isolation, alongside the existing account/upload/record/demo regressions. An earlier concurrent build interrupted the HTTP run; the standalone rerun passed. The suite uses disposable data and cleans up its own server/build artifacts.
- Production build was retried normally and with elevated permissions. The sandboxed attempt could not download the configured Google Fonts; the elevated attempt reached the existing Turbopack CSS worker failure while binding a local port (`Operation not permitted`). Production serving remains unverified; no framework/font configuration was changed for this authentication phase.

## Verification recorded on 22 October 2026

- Prisma validation and migration status passed against the existing development database. Its schema is already up to date; this phase requires no new migration.
- Lint and TypeScript checks passed. `npm test` passed 64 frontend cases and 20 backend cases, including the 12 new authentication/security cases.
- `npm run test:auth:http` passed against a disposable SQLite database and isolated Next.js server. It verified anonymous redirects for all six protected route families, anonymous RSC rejection, independent API authentication, real registration/login/logout, cookie attributes, duplicate registration, profile persistence/read-only email, two-account isolation, public demo separation, CSRF rejection, session replacement, forced expiry, and revoked-token replay rejection. Its server/data/build artifacts were cleaned up; an existing developer server was left running.
- Backend migration subprocesses and the live HTTP server required escalation because of sandbox restrictions. No browser was connected, so real browser form submission, password-manager behavior, keyboard interaction, and visual layout checks were not performed. HTTP and markup tests are not a substitute for those checks.
- Production build was attempted both normally and with escalation. Both attempts failed in the existing Turbopack CSS worker with a denied local port binding (`Operation not permitted`). Production build output and production HTTP serving remain unverified.
