# Relay · AI campaign workflow engine

Relay is a human-in-the-loop campaign workflow engine for freelancers, agencies, community teams and marketers. It transforms a brief into structured research, channel copy and an editable email draft, using each workspace owner's Google Gemini API key. External email is never sent until a reviewer explicitly approves the recipient and content.

**Existing live deployment (Cloudflare/Sites):** [Open Relay](https://relay-campaigns-tc.forgivingitem256.chatgpt.site)

**Vercel production deployment:** [Open Relay](https://relay-workflow-engine-zeta.vercel.app/) · [Health](https://relay-workflow-engine-zeta.vercel.app/api/health)

Verified on 28 December 2026: Vercel production deployment `dpl_4ZQ8JhSmBhXMLMsZdvQsCiSWvHeX` from source commit `a948097079e230d03f5debfedac895c459ad1074`, Node.js 22, Singapore function region. The public landing page, signup navigation, sign-in form and invalid-credential rejection worked; the health endpoint reported `ready: true`. Public email delivery, a genuine Gemini workflow, and authenticated dashboard screens remain unverified.

## Install as a PWA

Open the [production app](https://relay-workflow-engine-zeta.vercel.app/) in a supported browser, then use **Install app** or **Add to Home Screen** from the browser menu. The standalone manifest includes 192px, 512px, and maskable icons. The service worker uses a public offline fallback only; it never caches authenticated HTML, API responses, Gemini keys, workspace data, or POST requests. Signing in and running workflows require an internet connection.

The signup interface also provides a resend-confirmation action and clearer email delivery errors. Automated mocked regression tests cover these paths. Actual SMTP delivery and real Gemini execution remain unverified.

## Preview

These are actual screenshots of the existing live Site, not a claimed Vercel deployment. The Vercel edition uses Supabase Auth only, so it omits the Site-specific ChatGPT sign-in option.

| Landing | Public registration |
|---|---|
| ![Live landing](docs/screenshots/landing.jpg) | ![Live registration](docs/screenshots/signup.jpg) |

Authenticated dashboard screenshots and real provider output are not included because no verified test account and provider credential were available. The dashboard source is included.

## Use cases

| User | Example workflow | Outcome |
|---|---|---|
| Marketing agency | Turn a new client brief into a campaign for email and social channels | Consistent channel-specific drafts with a human review gate |
| Freelancer | Prepare an outreach campaign and follow-up email | Faster drafting without handing the platform an unrestricted sending permission |
| Campus community | Plan event announcements and recruitment campaigns | Reviewable content, clearer team responsibilities and activity history |
| Brand operator | Draft an update to a client or subscriber group | Exportable copy, with optional approved delivery through Resend |

## What is included

- Email/password registration and sign-in, session refresh, logout and password recovery.
- Private workspaces and role-based access for owners, editors, reviewers and viewers.
- Bring-your-own Gemini key; encrypted, revision-bound workspace credentials.
- Durable campaign pipeline: intake, campaign planning, draft, review, optional delivery.
- Scheduled background processing, bounded retry backoff and job leasing.
- Activity events, audit history and email approval.
- Optional Resend delivery with a verified sender; Gmail OAuth is not configured.
- Secure same-origin API, server-side validation, database RLS and provider error handling.

Relay is not a general-purpose arbitrary visual workflow builder. The scheduler executes queued steps periodically; user-defined recurring campaigns and a visual node editor are not included.

## Architecture

```mermaid
flowchart LR
  U[Visitor] --> V[Vercel Node.js function]
  V --> A[Supabase Auth]
  V --> E[Relay Supabase Edge Function]
  E --> P[(PostgreSQL RLS)]
  P --> C[pg_cron / pg_net]
  C --> E
  E --> G[Gemini API]
  E --> H[Human review]
  H --> R[Optional Resend delivery]
```

The React/TypeScript interface is bundled with esbuild. Vercel serves the interface and same-origin API via a Node.js Web handler. The backend uses TypeScript, Drizzle, PostgreSQL and Supabase Edge Functions. The independent Supabase scheduler continues to run without a Vercel cron subscription.

For Vercel, the gateway never trusts ChatGPT identity headers. It verifies the native Supabase access token server-side and sends only a verified identity to the backend. The Vercel-specific gateway token is distinct from the original Site token and its backend scope requires native identities. User credentials are never copied into the frontend bundle, repository or logs.

## Local prerequisites

- Node.js 22 and npm.
- Access to a dedicated Supabase project, with its public URL and publishable key.
- A working deployed Relay backend, SMTP for public confirmation/recovery, and a valid user-owned Gemini key for a genuine workflow test.

```bash
npm ci
npm test
npm run build:edge
```

The generated Web handler bundle in `worker/index.js` is built from source by `npm run build` and is intentionally excluded from Git. CI builds and validates the generated handler.

## Deploy to Vercel

### 1. Publish this source to GitHub

Create a public repo, initialize it or push this folder with Git CLI. Ensure hidden files (.github, .env.example, .gitignore) are included. Do not commit any populated .env or provider credentials. Review the repo before making it public. No license is assigned here without the owner's choice.

### 2. Configure the backend

For the existing Relay Supabase project, retain all data, migrations, scheduler and existing encrypted credentials. Do **not** rerun migrations. Make a backup or verify recovery options before a backend change.

Build the Edge Function with `npm run build:edge`. Deploy `edge/release/index.js` as `relay-api` using Supabase's approved deployment mechanism. It authenticates gateway requests internally, so the existing function uses verify_jwt=false. This updated version recognizes both the existing Site gateway and a distinct native-only Vercel gateway.

On a fresh Supabase project, first apply the SQL in `edge/migrations/` in chronological order against an empty dedicated database. Replace the original project URL in the two scheduler migrations with your own Supabase function URL before applying them. The migrations generate the encryption master and scheduler secrets in Vault. Do not reuse encryption material from an unrelated project.

Generate a new cryptographically random 32-byte hex token in a secure terminal or password manager. Store the raw value only in Vercel's server-side secret environment, and save its SHA-256 hexadecimal digest (not the raw token) in Supabase Vault as **relay_vercel_digest**. Manage this entry through the project's SQL editor or Vault UI; never paste the raw token into a public file, issue, or this README. Keep the existing relay_site_digest and relay_master_v1 intact.

### 3. Import the GitHub repo in Vercel

Choose framework **Other**, install command `npm ci`, build command `npm run build`, output directory `public`. The included `vercel.json` contains rewrites and the Node.js Function configuration. Use a plan that is appropriate for your actual usage and budget.

Add the following **server-side** environment variables in Vercel Settings → Environment Variables:

| Variable | Example / source |
|---|---|
| SUPABASE_URL | Supabase project URL |
| SUPABASE_PUBLISHABLE_KEY | Project publishable key |
| RELAY_ENDPOINT | Project URL + /functions/v1/relay-api |
| RELAY_GATEWAY | Newly generated raw Vercel gateway token, secret |

Do not prefix the gateway value with NEXT_PUBLIC or add it to any client bundle. Set a suitable production scope and redeploy after environment changes.

### 4. Configure signup and recovery

Enable Supabase email/password Auth, keep email confirmation enabled and add the actual Vercel domain as Site URL and allowed redirect URLs `https://YOUR_DOMAIN/auth` and `https://YOUR_DOMAIN/auth?mode=reset`. Configure custom SMTP and appropriate rate limits for public users. Supabase's default SMTP is restricted to organization-authorized addresses and is not production email infrastructure. See [Supabase SMTP documentation](https://supabase.com/docs/guides/auth/auth-smtp).

Never disable email verification to bypass delivery restrictions.

### 5. Verify production before announcement

- Open the actual Vercel production URL and confirm `/api/health` reports ready.
- Register a real test user, receive and verify the email, sign in, refresh, log out and recover the password.
- Create a workspace and connect a user-owned Gemini key. Generate a campaign with a non-sensitive sample brief.
- Observe all queued steps in history through review. Confirm failure/retry handling with a controlled fixture.
- Test a second user's denied access and valid invitation.
- If email delivery is needed, connect Resend and send only an explicitly approved test email to a controlled inbox. Confirm delivery status.
- Verify production environment scopes, budget, limits and logs. Do not expose service-role or master encryption keys.

## Example test campaign

**Name:** Campus cloud workshop
**Objective:** Encourage students to register for a beginner-friendly cloud workshop.
**Audience:** Undergraduate technology students interested in AWS.
**Channels:** LinkedIn, email and a short event announcement.

Expected: a structured plan and draft copy. Relay must present the draft for review; it must never automatically send mail before explicit approval.

## Verification status

| Check | Result |
|---|---|
| Local Vercel handler build | Passed |
| Local mocked route, native identity and cookie tests | Passed |
| Local mocked registration, refresh, recovery, sign-out | Passed |
| Local cross-origin and synthetic platform-header spoofing protections | Passed |
| Edge Function bundle | Built |
| Original live Site | Published version 6 |
| Original database isolation, worker leases, retry events | Passed rollback-only SQL tests |
| Public GitHub repository | Source published |
| Vercel production URL | READY — public landing and signup navigation verified |
| Vercel backend health | `ready: true` |
| Invalid credentials on Vercel | Correctly rejected |
| Vercel build dependency audit | 0 vulnerabilities reported at build time |
| Vercel production error logs | No error/fatal records found in initial 30-minute scan |
| Real public registration/recovery, provider execution and sending | Not verified |

Run `npm test` for the handler checks and `npm run build:edge` for the backend bundle. `tests/tenant-isolation.sql` is a rollback-only fixture for a dedicated test database; inspect it before executing. CI performs build and mocked checks. A successful build is not an end-to-end provider integration test.

## Data and security

Use user-owned provider credentials and explicit permission to pass briefs to Gemini. Only the current worker lease may retrieve the corresponding encrypted provider credential. All team access is scoped to authorized workspace members. Do not use confidential real client data for testing. Rotate exposed secrets, keep audit logs private and evaluate retention requirements before wider rollout.

## Cost

Reuse the existing Singapore Supabase project without provisioning another paid resource, subject to its limits. Gemini and Resend charges and quotas depend on the visitor's provider account. Vercel eligibility, plan limits and commercial-use requirements are governed by Vercel's current terms; no paid plan is selected automatically.
