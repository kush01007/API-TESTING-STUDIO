# Platform authentication and workspace access

For the current account-switch safeguards, browser recovery policy and deployment checks, see [Security review](SECURITY_REVIEW.md).

Platform authentication identifies the person signed in to the studio. Authorization limits what that account can access. The Request Builder’s Auth tab configures credentials for the separate API under test. The studio session is never forwarded to the sandbox.

## Email/password sign-in and sessions

```mermaid
sequenceDiagram
  participant Browser
  participant API as Account route
  participant DB as PostgreSQL
  Browser->>API: Signup or login over the studio origin
  API->>API: Check Origin, request header, input and attempt limits
  API->>DB: Create account with password hash or read credentials by email
  API->>API: Hash signup password or verify login password
  API->>DB: Create session with token hash and revoke prior browser session
  API-->>Browser: Public account identity and HttpOnly session cookie
  Browser->>API: Logout with session cookie and same-origin checks
  API->>DB: Delete matching session
  API-->>Browser: Clear session cookie
```

Signup validates the full name, normalized email and matching password confirmation on the server. The form provides the same validation for feedback. Passwords require at least 15 characters and are bounded to 256 UTF-16 code units. Spaces and long passphrases are supported. The database unique constraint catches concurrent signup attempts for the same email. Signup creates the account and session in one transaction. The session opens verification and account settings. Access to saved workspace data and testing APIs starts after email verification.

Password hashing is a one-way operation. A random 16-byte salt makes the same password produce a different stored hash on every registration. Node’s asynchronous scrypt uses `N=2^17`, `r=8`, and `p=1` to make guessing expensive in both CPU and memory. The stored representation includes its format version and salt. Login runs scrypt for unknown accounts, legacy accounts and wrong passwords, compares fixed-length values in constant time, and returns one generic credential failure. [OWASP password storage guidance](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html)

The server creates an opaque token from 32 random bytes. The browser receives the token as a host-only, HttpOnly, SameSite=Lax cookie on path `/`. Production uses a Secure `__Host-` cookie. PostgreSQL stores a SHA-256 hash of the token. A stolen hash cannot be used directly as a browser cookie. The database checks expiration on each authenticated request. Sessions last seven days, survive application restarts, and are separate across devices. Signing in rotates the current browser’s token. Signing out deletes its row before clearing the cookie, so replaying that cookie fails. Database-backed sessions support immediate revocation through row deletion and keep account data out of the token. A self-contained JWT can be checked without a database lookup, which also means revoking it early usually requires an additional server-side check. [OWASP session management guidance](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html)

## Google sign-in and linking

Verified Google-only users can choose **Set a password** in account settings. The studio requires a signed-in session to request and redeem the link. A separate `PASSWORD_SETUP` token expires after 15 minutes and binds the account and verified address. Redemption checks the current Google identity and requires an empty password hash inside the account transaction. It consumes the token, sets the first password and revokes existing sessions. Sign in again using either linked method. The signed-out recovery endpoint remains generic and only issues reset links for existing password credentials.

OAuth 2.0 gives the studio a short-lived authorization code. OpenID Connect adds a signed identity token so the studio can establish who signed in. `openid-client` discovers Google's HTTPS endpoints, exchanges the code, and verifies the signature and identity claims. The studio checks the issuer, audience, authorized party when present, expiration, nonce and verified email before reading the stable Google subject. It requests only `openid email profile`. [Google OpenID Connect documentation](https://developers.google.com/identity/openid-connect/openid-connect)

The POST start route sets a signed, HttpOnly ten-minute challenge cookie. State binds the callback to that initiating browser, the nonce binds the ID token to the login attempt, and S256 PKCE binds the authorization code to its verifier. The callback consumes the browser challenge, and Google enforces one-time use of the code. After the callback, the studio issues its usual database-backed session. Google access tokens, refresh tokens and ID tokens are discarded. Google directly provides identity, and the studio manages users and sessions in PostgreSQL. Firebase Authentication would add a separate hosted authentication layer and is outside this design.

The stable Google subject identifies returning accounts even if their Google email changes. A verified Gmail or matching Google Workspace domain may establish email ownership from Google's assertion. A verified Google identity with a third-party address must also confirm a studio verification link. Google-only accounts have no password and receive no password reset email. [Google guidance on email authority](https://developers.google.com/identity/sign-in/web/backend-auth)

A signed Google sign-in can link an existing password account when its Studio email is already verified, the normalized emails match, and Google is authoritative for the address. An unverified or non-authoritative match requires password sign-in, Studio email verification and **Account settings → Connect Google** with the current password. That callback requires the same unexpired Studio session and a matching email returned as verified by Google. A conflicting Google subject is rejected. Updates lock the existing account, enforce the unique Google subject and record the link method in `GoogleLinkEvent`. Both paths retain the existing user ID, password and memberships. [Google guidance on email authority](https://developers.google.com/identity/sign-in/web/backend-auth)

## Verification, recovery and account settings

Brevo only delivers the studio's transactional messages. Signup and resend issue a verification link valid for 24 hours. Forgot Password always gives the same acceptance response for valid email-shaped input when delivery is configured. It schedules the lookup and possible send after the response. The 30-minute reset link is sent only for an account with a password.

```mermaid
flowchart LR
  A[Signup or recovery request] --> B[Store hash and expiration in PostgreSQL]
  B --> C[Send link through Brevo]
  C --> D[Open studio page and confirm by POST]
  D --> E[Atomically consume valid token]
  E --> F[Mark email verified]
  E --> G[Set new password and revoke sessions]
```

Both links carry an opaque 32-byte token in the URL fragment so browsers omit it from the HTTP request URL and referrer. Opening the page with GET leaves the token available. An explicit same-origin POST checks the SHA-256 token hash, account, intended email address and expiration. Each account has one current token per purpose. Issuing a replacement after the one-minute cooldown invalidates the previous link. A row lock and atomic claim serialize token consumption and credential updates. [OWASP password recovery guidance](https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet.html)

### Confirm email in another browser

Open the email link at `/verify-email/confirm` and select **Verify email**. A signed-out password user enters the password they chose at signup. That extra proof prevents an unsolicited email from activating a password account someone else created. A matching studio session already supplies this proof. Google-only accounts that require direct email verification use a matching Google sign-in session. Signing in through Google follows the existing provider checks. [OWASP email address verification guidance](https://wstg.owasp.org/latest/07-Identity_Management/05-Email_Address_Verification/)

The verification request marks the address verified and never creates a session or cookie. The confirmation browser shows the result. The original waiting page polls `GET /api/auth/session` roughly every four seconds, with one request at a time and no token lookup. It opens the workspace when its own session reports a verified address, or opens login if that session expires. Navigating away cancels polling. Already verified accounts go directly to the workspace after login.

The waiting page displays the current email address, delivery status and the resend countdown. **Entered the wrong email?** is available only for an unverified password account with no linked Google identity. It requires the current password and validates the replacement email. The transaction updates the address, checks database uniqueness, and invalidates outstanding verification and reset links. The studio then requests a fresh link for the replacement address. The migration binds existing outstanding links to their current email address.

### Password recovery

Forgot Password keeps its generic response. Reset works from a signed-out browser and leaves a link unconsumed until the new password and confirmation are submitted. Reset and password change revoke all sessions and outstanding reset links. Changing a password from account settings requires the current password. Account settings also support editing the display name and signing out the current session or all sessions. The all-session action requires confirmation.

## Workspace requests

```mermaid
flowchart LR
  B[Browser session cookie] --> R[Protected page or route]
  R --> S[Resolve unexpired session in PostgreSQL]
  S --> U[Server-derived user ID]
  U --> P[Project scoped to that owner]
  P --> C[Collection scoped to that project]
  C --> V[Saved request scoped to that collection]
```

Private pages redirect to `/login`. Unverified users land on `/verify-email` when opening the workspace. Its APIs return HTTP 401 for a missing session and 403 for an unverified session or an insufficient role. After authentication the server loads the account's workspace membership. It checks the role and scopes project, collection and saved request operations to their full parent path. Missing membership, a wrong parent and an unavailable resource return the same HTTP 404. Workspace invitation review can resume after password or Google sign-in and verification. The verified matching account must explicitly accept the invitation through `PATCH`. [Workspace authorization and invitation flow](ARCHITECTURE.md#persistent-workspace)

Cross-site request forgery (CSRF) abuses cookies that a browser attaches automatically. Account POST and PATCH routes use the exact studio `Origin` and `X-Studio-Request: 1`. Google sends a top-level GET callback protected by the signed browser challenge. The loopback development server accepts its own origin. Production requires a canonical HTTPS `APP_URL` matching `STUDIO_ORIGIN`. Sandbox execution stays development-only, still checks the target origin and prevents following redirects. [API reference](API_REFERENCE.md)

## Provider setup and manual verification

1. In the ignored `.env`, set `APP_URL=http://localhost:3000` and keep the existing `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. Use a Google OAuth **Web application** client with the exact authorized redirect URI `http://localhost:3000/api/auth/google/callback`. For a consent screen in Testing, add the Google address you plan to use as a test user.
2. In Brevo, verify a sender under **Senders & IP** and create a transactional v3 API key under **Settings → SMTP & API → API Keys**. Set `BREVO_API_KEY`, `BREVO_SENDER_EMAIL` and `BREVO_SENDER_NAME` in `.env`. Enable transactional sending for the Brevo account. Use HTTPS for a hosted studio and make sure your email client preserves the link fragment. If a rewritten link loses the fragment, copy the address shown in the email into your browser. Treat provider email previews and link analytics as sensitive and restrict their access. [Brevo transactional API setup](https://developers.brevo.com/docs/send-a-transactional-email)
3. Apply the migrations to the designated development database with `npm run db:migrate` and restart `npm run dev`. Open `http://localhost:3000/login` and choose **Continue with Google**. Complete consent with a disposable Google identity, sign out, then repeat approval to confirm it returns to the same workspace. To test linking, use a different verified password account that matches your test Google address and start from its account settings.
4. Sign up with an inbox you control. Keep the waiting page open in Browser A. Open the verification link in a signed-out Browser B, enter the signup password, and choose **Verify email**. Confirm that Browser A opens the workspace and Browser B stays signed out. On a second physical device, the link needs an application origin that device can reach. A `localhost` URL only works on the host machine. For a hosted deployment, use a reachable HTTPS `APP_URL` and matching `STUDIO_ORIGIN`.
5. Use **Forgot password?** for the same account. In Brevo's transactional logs confirm delivery and open the reset link from the inbox. Set a new password, then check the old password, earlier sessions and the used link are rejected.

The development terminal reports whether the Brevo variables are present and runs a three-second, read-only transactional email statistics check when Next.js starts. The check works with Restricted access and Transactional Email permissions. Recognized Brevo errors distinguish insufficient permissions from an unauthorized server IP without printing the provider response. Submissions log the HTTP outcome and message ID when available. Use the ID to check actual delivery in Brevo's transactional logs. [Transactional email statistics](https://developers.brevo.com/reference/get-aggregated-smtp-report) · [Brevo API key permissions](https://help.brevo.com/hc/en-us/articles/40158285046930-About-API-key-permissions)

## Current limitations

MFA, changing an already verified address, and provider unlinking are deferred. Signup returns HTTP 409 for a duplicate normalized email, so registration can reveal whether an address is in use. Login returns the same credential error for unknown addresses and wrong passwords. Brevo receives message bodies to deliver the email, and an accepted API response does not guarantee inbox delivery.

The per-process limiter caps signup, login, verification, recovery, Google starts and password checks. It permits up to 60 attempts per 15-minute window and two concurrent password operations. Counters reset on restart and do not coordinate between instances. The one-minute email resend interval is persisted in PostgreSQL. A public deployment needs a distributed limiter, delivery monitoring, TLS and proxy configuration review, and an expired-session and token cleanup job. Redact authentication request bodies, OAuth callback query strings and cookie headers in infrastructure logs. Production credentials belong in the deployment’s secret store.
