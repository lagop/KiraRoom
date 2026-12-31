# Operational runbook

> Living document for the day-to-day operation of KiraRoom SaaS.
> Generated as part of the zero-budget launch roadmap (Sprint 1, Workstream 1.3).
> This is the **only** doc ops should need during normal operation.

## Critical facts (memorize these)

| Item | Value |
|---|---|
| Production API | `https://api.kiraroom.net` |
| Production dashboard (tenants) | `https://app.kiraroom.net` |
| SaaS admin console | `https://admin.kiraroom.net` |
| Commercial website | `https://kiraroom.com`: static site in the private repo `lagop/kiraroom-landing`, published to Hostinger from `main` (see [website.md](website.md)) |
| Database host | Hostinger VPS, **NOT** exposed to internet |
| Deploy method | Hostinger hPanel → VPS → Docker Manager → Compose URL |
| Compose source | `https://raw.githubusercontent.com/lagop/KiraRoom/main/docker-compose.prod.yml` |
| Env vars the operator sets | `ops/deploy/.env.production.hostinger` -- they reach a container **only** if that service forwards them in the compose |
| Database backups | Daily, encrypted (age); 14 days on the server, 35 days + monthly for 400 days off-site once `BACKUP_REMOTE` is set |
| WAL archive retention | 30 days |
| Sentry-compatible error tracking | GlitchTip self-hosted at `https://glitchtip.kiraroom.net` |
| Status page | TBD (free tier: Instatus or BetterStack) |

## Publishing a version without a cut

How production is updated today, over SSH. The Hostinger flow further down
still works, but it replaces each container with nothing in its place: some
15 to 25 s in which KiraRoom does not answer.

1. Before: a database dump, and the running images tagged as
   `kiraroom-<service>:rollback-<time>`.
2. Check out the commit in `/opt/kiraroom` and build `kiraroom-backend:local`
   and `kiraroom-frontend:local` (the `docker build` lines of
   `ops/deploy/build-images.sh`; not that script, which then recreates the
   whole stack). The running containers are not touched by a build.
3. `ops/deploy/switch-version.sh backend frontend` (or only one of them).

The script starts the new version next to the old one, moves the traffic over
and only then stops the old one; its header explains each step. If the new
version does not start, the old one goes on as if nothing had happened.

What makes it work, and should not be undone by accident:

- the healthcheck fails when `/tmp/draining` exists, which is how Traefik is
  told to stop sending requests to an instance;
- `common/graceful-shutdown.ts`: on SIGTERM the backend finishes the requests
  and jobs in hand. `stop_grace_period` must stay longer than its times;
- `RELIEF_INSTANCE=true`: the second backend runs no scheduled jobs, so no
  reminder goes out twice;
- **the old version runs for about a minute on the new database.** A migration
  only adds: a column is removed in a later release than the one that stops
  using it. The script looks for the usual offenders and refuses; it does not
  replace reading the migration.

When it refuses, it says why and changes nothing. `--with-cut` replaces the
container the old way: needed the first time (the version before this script
cannot be drained), and whenever the Traefik labels change.

Going back is the same: tag the `rollback-<time>` images as `:local` and run
the script again (`--with-cut` if they are older than it).

## Deploy flow

Every push to `main` deploys via **Hostinger Docker Manager** with zero CI deploy steps:

1. **Local**: open a PR from `develop` → `main`. CI (`.github/workflows/ci-cd.yml`)
   runs lint + type-check + backend/frontend tests + a Docker build smoke
   test. No GHCR push, no SSH. The PR template forces you to confirm
   the env var changes, migrations, and rollback plan.
2. **Merge PR** to `main`. Branch protection requires 1 approval and
   all CI checks green.
3. **Open Hostinger hPanel → VPS → Docker Manager → Compose → URL**.
   Paste:
   ```
   https://raw.githubusercontent.com/lagop/KiraRoom/main/docker-compose.prod.yml
   ```
   Click **Deploy**.
4. **Hostinger clones the repo, runs `docker compose up -d --build`**
   with the env vars you have entered in the UI. Those values are the
   *deploy* environment: compose substitutes them into
   `docker-compose.prod.yml`, but a container only receives one if that
   service lists it under `environment:`. See **Environment variables
   reach a container only if the compose forwards them** below. First
   build takes ~5–10 min (Prisma + Next.js); subsequent rebuilds are
   2–3 min thanks to Docker layer cache.
5. **Smoke test**: visit `http://<vps-ip>:3000` (frontend) and
   `http://<vps-ip>:3001/api/v1/ping` (backend) before pointing DNS.

### Environment variables reach a container only if the compose forwards them

This is the single most expensive thing to get wrong here, so it has its
own section.

Setting `FOO=bar` in Hostinger's Environments box does **not** put `FOO`
into any container. It puts it into the environment compose itself runs
with. The backend sees `FOO` only because `docker-compose.prod.yml` says:

```yaml
  backend:
    environment:
      FOO: ${FOO:-}
```

For a long time it did not. The compose forwarded 11 variables while
`ops/deploy/.env.production.hostinger` documented 54, so 40+ values were
set correctly in the UI and silently ignored. Login failed with
"Failed to fetch" because `CORS_ALLOWED_ORIGINS` never arrived and the
allow-list fell back to `http://localhost:3000`; e-mail, Sentry, SMS and
the Meta webhook signature check had simply never been on.

To see what a container actually has:

```bash
docker exec kiraroom-backend-prod printenv | sort
```

`packages/backend/src/deploy-env-forwarding.spec.ts` now fails the build
when the template and the compose disagree, so this should not recur. If
that spec fails, it is telling you a variable is documented but not
forwarded (or required but not documented) -- not that the test is wrong.

### Before deploying: secrets that now block boot

The backend refuses to start, rather than running insecurely, when any of
these is missing in production. A refusing container restart-loops, never
reaches `healthy`, and Traefik therefore drops its router and serves a
404 with a self-signed certificate -- i.e. it looks exactly like the
outage in **Failure: API down**.

| Variable | Generate with | Why it blocks boot |
|---|---|---|
| `JWT_SECRET` | `openssl rand -base64 48` | Weak or placeholder secrets let anyone mint tokens for any user |
| `JWT_REFRESH_SECRET` | `openssl rand -base64 48` | Must differ from `JWT_SECRET`. Unset, @nestjs/jwt signs refresh tokens with `JWT_SECRET`, so any access token can be redeemed at `/auth/refresh` for a fresh pair, indefinitely |
| `OAUTH_STATE_SECRET` | `openssl rand -base64 48` | Signs the accounting OAuth `state` parameter |
| `STRIPE_WEBHOOK_SECRET` | Stripe dashboard | Only when `STRIPE_SECRET_KEY` is set; without it the webhook accepts unsigned events |

So: **add the variable to Hostinger Environments first, then redeploy.**
Doing it in the other order produces a stack that looks deployed and
answers nothing.

### Updating after that

Every subsequent deploy:

1. Push changes to `develop`, open a PR, get CI green, merge to `main`.
2. Open Hostinger Docker Manager → your stack → **Redeploy** (or paste
   the URL again if "Redeploy" doesn't re-clone).

If Hostinger's "Redeploy" doesn't re-clone the repo (it depends on
their exact implementation), the workaround is to delete the stack
and recreate it from the URL.

### First-time VPS bootstrap

You do NOT need to SSH into the VPS for the initial deploy. The Hostinger
Docker Manager handles everything as long as Docker is installed on
the VPS (it is by default on Hostinger VPS plans).

If you do need shell access (for certbot first-time issuance, log
inspection, or `docker exec` debugging):

```bash
ssh root@<vps-ip>
# or, if you created a non-root deploy user:
ssh kiraroom@<vps-ip>
```

`ops/deploy/bootstrap-hostinger.sh` is kept as a reference for setting
up a non-root deploy user + certbot + firewall if you choose to harden
beyond the Hostinger defaults. You don't have to run it.
2. **VPS** (`/opt/kiraroom/deploy-prod.sh`):
   - `docker compose -f docker-compose.prod.yml pull` for the new SHA
   - `docker compose ... up -d` — Docker recreates only changed services
   - backend entrypoint runs `prisma migrate deploy` before booting, so
     schema migrations land on every release
   - script waits up to 120 s for the backend healthcheck to go green
   - if healthcheck fails, dumps the last 80 lines of backend logs and
     exits non-zero (CI fails the deploy)

### Legacy: CI-driven deploy via SSH

The Hostinger Docker Manager flow replaced the previous CI → VPS_SSH
flow on 2026-09-10. The old approach (build + push to GHCR, then
`appleboy/ssh-action` to invoke `ops/deploy/deploy-prod.sh`) is kept
in git history if you ever want to resurrect it for multi-VPS or
true zero-touch CI deploys. To do so:

1. Restore the `deploy-production` job in `.github/workflows/ci-cd.yml`.
2. Re-add the GHCR push in the `build` job.
3. Set repo secrets `VPS_HOST`, `VPS_USER`, `VPS_SSH_KEY`.
4. Restore `image:` references in `docker-compose.prod.yml` (drop the
   `build:` blocks I added in this commit).

### First-time VPS bootstrap (only if you need shell access)

### Adding a new deploy secret

With the Hostinger Docker Manager flow, env vars are entered in the
hPanel UI per service when you create/redeploy the stack. To change
a secret after the initial setup:

1. Open Hostinger hPanel → VPS → Docker Manager → your KiraRoom stack
2. Edit → find the service → update the env var value → Save
3. Hostinger re-deploys the affected service with the new env

For one-off inspection or rotation that the UI doesn't cover, SSH
in:

```bash
ssh root@<vps-ip>
docker exec kiraroom-backend-prod env | grep -E "ANTHROPIC_API_KEY|DEFAULT_LLM_PROVIDER"
# (value will be masked; this is for confirming presence only)
```

### Rotating the LLM provider key

The virtual receptionist and Staff Copilot both call the LLM service.
If a key is revoked or rate-limited:

1. Sign in to console.anthropic.com (the receptionist and the copilot
   run on Anthropic only).
2. Mint a new key.
3. Paste it in the admin console (Plataforma > LLM) and press
   "Probar conexión"; the backend picks it up on the next request.
4. Verify a chatbot reply still works in the dashboard — the LLM
   service logs the provider + response time per call.

The key is stored encrypted in the platform LLM config row, not per
salon.

## Recovering the platform owner (lost password or lost phone)

Re-running the seed script is the recovery path. On an existing account it:
sets the new password, clears the lockout, **switches two-step verification
off and deletes its secret and recovery codes**, and ends every session
(including any open support session):

```bash
printf '%s' 'the new password' | docker exec -i \
  -e SAAS_OWNER_EMAIL='you@yourdomain.com' \
  kiraroom-backend-prod node dist/scripts/seed-saas-owner.js --password-stdin
```

Then sign in at `/saas/login` and turn two-step verification on again in
`/saas/seguridad` straight away (new QR, new recovery codes).

If only the password was lost and the authenticator app still works, add
`--keep-2fa` to leave two-step verification as it is.

A lost password with the authenticator still at hand can also go through
"¿Has olvidado la contraseña?" on `/saas/login` (the usual reset email).

**Mandatory 2FA for the platform owner (audit 8 D15).** `SAAS_OWNER_2FA_REQUIRED=true`
in the backend's environment makes the console usable only with two-step
verification on: without it, every console route answers 403
`SAAS_OWNER_2FA_REQUIRED` and the console sends her to `/saas/seguridad`
to set it up (sign-in, profile, 2FA setup, password change and sign-out keep
working). Default `false`; turn it on only once 2FA is on and the recovery
codes are kept somewhere safe. The seed recovery above still works with it on:
it clears 2FA, and the next sign-in lands on the setup page.

Wrong passwords for the platform owner lock the **address** they come from
(5 in 30 minutes), not the account, so a stranger cannot keep you out; from
another network you can still sign in.

## First deploy: creating the platform owner

A fresh database has no users, so nobody can sign in to the SaaS console. After
the stack is up and `migrate deploy` has created the schema:

```bash
printf '%s' 'the password' | docker exec -i \
  -e SAAS_OWNER_EMAIL='you@yourdomain.com' \
  kiraroom-backend-prod node dist/scripts/seed-saas-owner.js --password-stdin
```

Pipe the password rather than passing it as `-e SAAS_OWNER_PASSWORD=...`. On a
command line it lands in `ps`, in shell history, and in anything that logs
commands — and it crosses every shell between you and the container. Two levels
of quoting (ssh, then the remote shell) is enough for a `# Operational runbook

> Living document for the day-to-day operation of KiraRoom SaaS.
> Generated as part of the zero-budget launch roadmap (Sprint 1, Workstream 1.3).
> This is the **only** doc ops should need during normal operation.

## Critical facts (memorize these)

| Item | Value |
|---|---|
| Production API | `https://api.kiraroom.net` |
| Production dashboard (tenants) | `https://app.kiraroom.net` |
| SaaS admin console | `https://admin.kiraroom.net` |
| Commercial website | `https://kiraroom.com`: static site in the private repo `lagop/kiraroom-landing`, published to Hostinger from `main` (see [website.md](website.md)) |
| Database host | Hostinger VPS, **NOT** exposed to internet |
| Deploy method | Hostinger hPanel → VPS → Docker Manager → Compose URL |
| Compose source | `https://raw.githubusercontent.com/lagop/KiraRoom/main/docker-compose.prod.yml` |
| Env vars the operator sets | `ops/deploy/.env.production.hostinger` -- they reach a container **only** if that service forwards them in the compose |
| Database backups | Daily, encrypted (age); 14 days on the server, 35 days + monthly for 400 days off-site once `BACKUP_REMOTE` is set |
| WAL archive retention | 30 days |
| Sentry-compatible error tracking | GlitchTip self-hosted at `https://glitchtip.kiraroom.net` |
| Status page | TBD (free tier: Instatus or BetterStack) |

## Deploy flow

Every push to `main` deploys via **Hostinger Docker Manager** with zero CI deploy steps:

1. **Local**: open a PR from `develop` → `main`. CI (`.github/workflows/ci-cd.yml`)
   runs lint + type-check + backend/frontend tests + a Docker build smoke
   test. No GHCR push, no SSH. The PR template forces you to confirm
   the env var changes, migrations, and rollback plan.
2. **Merge PR** to `main`. Branch protection requires 1 approval and
   all CI checks green.
3. **Open Hostinger hPanel → VPS → Docker Manager → Compose → URL**.
   Paste:
   ```
   https://raw.githubusercontent.com/lagop/KiraRoom/main/docker-compose.prod.yml
   ```
   Click **Deploy**.
4. **Hostinger clones the repo, runs `docker compose up -d --build`**
   with the env vars you have entered in the UI. Those values are the
   *deploy* environment: compose substitutes them into
   `docker-compose.prod.yml`, but a container only receives one if that
   service lists it under `environment:`. See **Environment variables
   reach a container only if the compose forwards them** below. First
   build takes ~5–10 min (Prisma + Next.js); subsequent rebuilds are
   2–3 min thanks to Docker layer cache.
5. **Smoke test**: visit `http://<vps-ip>:3000` (frontend) and
   `http://<vps-ip>:3001/api/v1/ping` (backend) before pointing DNS.

### Environment variables reach a container only if the compose forwards them

This is the single most expensive thing to get wrong here, so it has its
own section.

Setting `FOO=bar` in Hostinger's Environments box does **not** put `FOO`
into any container. It puts it into the environment compose itself runs
with. The backend sees `FOO` only because `docker-compose.prod.yml` says:

```yaml
  backend:
    environment:
      FOO: ${FOO:-}
```

For a long time it did not. The compose forwarded 11 variables while
`ops/deploy/.env.production.hostinger` documented 54, so 40+ values were
set correctly in the UI and silently ignored. Login failed with
"Failed to fetch" because `CORS_ALLOWED_ORIGINS` never arrived and the
allow-list fell back to `http://localhost:3000`; e-mail, Sentry, SMS and
the Meta webhook signature check had simply never been on.

To see what a container actually has:

```bash
docker exec kiraroom-backend-prod printenv | sort
```

`packages/backend/src/deploy-env-forwarding.spec.ts` now fails the build
when the template and the compose disagree, so this should not recur. If
that spec fails, it is telling you a variable is documented but not
forwarded (or required but not documented) -- not that the test is wrong.

### Before deploying: secrets that now block boot

The backend refuses to start, rather than running insecurely, when any of
these is missing in production. A refusing container restart-loops, never
reaches `healthy`, and Traefik therefore drops its router and serves a
404 with a self-signed certificate -- i.e. it looks exactly like the
outage in **Failure: API down**.

| Variable | Generate with | Why it blocks boot |
|---|---|---|
| `JWT_SECRET` | `openssl rand -base64 48` | Weak or placeholder secrets let anyone mint tokens for any user |
| `JWT_REFRESH_SECRET` | `openssl rand -base64 48` | Must differ from `JWT_SECRET`. Unset, @nestjs/jwt signs refresh tokens with `JWT_SECRET`, so any access token can be redeemed at `/auth/refresh` for a fresh pair, indefinitely |
| `OAUTH_STATE_SECRET` | `openssl rand -base64 48` | Signs the accounting OAuth `state` parameter |
| `STRIPE_WEBHOOK_SECRET` | Stripe dashboard | Only when `STRIPE_SECRET_KEY` is set; without it the webhook accepts unsigned events |

So: **add the variable to Hostinger Environments first, then redeploy.**
Doing it in the other order produces a stack that looks deployed and
answers nothing.

### Updating after that

Every subsequent deploy:

1. Push changes to `develop`, open a PR, get CI green, merge to `main`.
2. Open Hostinger Docker Manager → your stack → **Redeploy** (or paste
   the URL again if "Redeploy" doesn't re-clone).

If Hostinger's "Redeploy" doesn't re-clone the repo (it depends on
their exact implementation), the workaround is to delete the stack
and recreate it from the URL.

### First-time VPS bootstrap

You do NOT need to SSH into the VPS for the initial deploy. The Hostinger
Docker Manager handles everything as long as Docker is installed on
the VPS (it is by default on Hostinger VPS plans).

If you do need shell access (for certbot first-time issuance, log
inspection, or `docker exec` debugging):

```bash
ssh root@<vps-ip>
# or, if you created a non-root deploy user:
ssh kiraroom@<vps-ip>
```

`ops/deploy/bootstrap-hostinger.sh` is kept as a reference for setting
up a non-root deploy user + certbot + firewall if you choose to harden
beyond the Hostinger defaults. You don't have to run it.
2. **VPS** (`/opt/kiraroom/deploy-prod.sh`):
   - `docker compose -f docker-compose.prod.yml pull` for the new SHA
   - `docker compose ... up -d` — Docker recreates only changed services
   - backend entrypoint runs `prisma migrate deploy` before booting, so
     schema migrations land on every release
   - script waits up to 120 s for the backend healthcheck to go green
   - if healthcheck fails, dumps the last 80 lines of backend logs and
     exits non-zero (CI fails the deploy)

### Legacy: CI-driven deploy via SSH

The Hostinger Docker Manager flow replaced the previous CI → VPS_SSH
flow on 2026-09-10. The old approach (build + push to GHCR, then
`appleboy/ssh-action` to invoke `ops/deploy/deploy-prod.sh`) is kept
in git history if you ever want to resurrect it for multi-VPS or
true zero-touch CI deploys. To do so:

1. Restore the `deploy-production` job in `.github/workflows/ci-cd.yml`.
2. Re-add the GHCR push in the `build` job.
3. Set repo secrets `VPS_HOST`, `VPS_USER`, `VPS_SSH_KEY`.
4. Restore `image:` references in `docker-compose.prod.yml` (drop the
   `build:` blocks I added in this commit).

### First-time VPS bootstrap (only if you need shell access)

### Adding a new deploy secret

With the Hostinger Docker Manager flow, env vars are entered in the
hPanel UI per service when you create/redeploy the stack. To change
a secret after the initial setup:

1. Open Hostinger hPanel → VPS → Docker Manager → your KiraRoom stack
2. Edit → find the service → update the env var value → Save
3. Hostinger re-deploys the affected service with the new env

For one-off inspection or rotation that the UI doesn't cover, SSH
in:

```bash
ssh root@<vps-ip>
docker exec kiraroom-backend-prod env | grep -E "ANTHROPIC_API_KEY|DEFAULT_LLM_PROVIDER"
# (value will be masked; this is for confirming presence only)
```

### Rotating the LLM provider key

The virtual receptionist and Staff Copilot both call the LLM service.
If a key is revoked or rate-limited:

1. Sign in to console.anthropic.com (the receptionist and the copilot
   run on Anthropic only).
2. Mint a new key.
3. Paste it in the admin console (Plataforma > LLM) and press
   "Probar conexión"; the backend picks it up on the next request.
4. Verify a chatbot reply still works in the dashboard — the LLM
   service logs the provider + response time per call.

The key is stored encrypted in the platform LLM config row, not per
salon.

### Rotating META_TOKEN_ENCRYPTION_KEY

Despite its name, `META_TOKEN_ENCRYPTION_KEY` is the **single master
key** of `EncryptionService`. It encrypts every stored secret: the
platform console's Stripe, Resend and AI keys, the salons' Stripe keys,
WhatsApp/Meta/Telegram tokens, fiscal certificates, accounting tokens
and two-step secrets. There is no in-app rotation.

**Never change it in `.env` on its own.** Every one of those values
becomes unreadable: the console marks Stripe, email and AI as "sin
configurar" in red (they do not fall back to the `.env` values, which
could switch Stripe from test to live mode), salons lose their
channels, and two-step sign-in stops working.

To rotate it (only if it leaked):

1. Back up the database first (see "Backups").
2. Generate the new key: `openssl rand -base64 32`.
3. Dry run, from `packages/backend` (inside the backend container or
   with the production `DATABASE_URL`):
   `OLD_KEY=<current value> NEW_KEY=<new value> npx ts-node scripts/reencrypt-secrets.ts`.
   It prints per column how many values it would re-encrypt and how
   many it cannot open; it never prints a value. Anything "unreadable"
   means OLD_KEY is not the key in use: stop.
4. Run it again with `--apply` (one transaction, all or nothing).
5. Straight away set `META_TOKEN_ENCRYPTION_KEY=<new value>` in
   `/opt/kiraroom/.env.production` and
   `docker compose -f docker-compose.prod.yml --env-file .env.production up -d backend`.
   Between steps 4 and 5 the running backend cannot read the secrets.
6. Check the console: Stripe, Email and IA show no red notice.

### Switching KiraRoom's Stripe from test to live

KiraRoom's own Stripe account (it bills the salons) is set in the
console (Ajustes > Stripe) over the `.env`. The secret key and its
webhook secret always come from the same place (console or `.env`),
and the console refuses a mix.

The console keeps two key sets side by side: the one in force and the
saved one of the other mode (secret key, publishable key and webhook
secret). A big card per mode shows which is "En uso", and "Pasar a modo
real" / "Pasar a modo de pruebas" swaps the two sets in one step (and
saves the old one in the other's place, so pressing it again undoes it).

1. In Stripe (live mode) create the webhook to
   `https://api.kiraroom.net/api/v1/webhooks/stripe` with the seven
   events the console lists, and copy its signing secret.
2. In the console, under "Claves del modo real, guardadas sin usar",
   paste the live secret key, the publishable key and that webhook
   secret, and press "Guardar" (nothing is used yet; the mode stays).
3. Press "Pasar a modo real". Before switching, the console shows how
   many salons have a test-mode customer or subscription and which
   active plans were paid in test mode: review them (those salons must
   contract again; their test plans stay active in the database until
   you change them). Alternative if the `.env` already holds the live
   trio: "Volver a lo del servidor (.env)".
4. The test set is now the saved one, and its webhook secret is "the
   other mode's": test events still arriving (retries, renewals of test
   subscriptions) are acknowledged with 200 and ignored, instead of
   failing until Stripe disables the endpoint. To go back to test (for
   example to try a flow), press "Pasar a modo de pruebas". Once no test
   events arrive and test mode is not needed, delete the test webhook in
   Stripe and use "Borrar lo guardado del modo de pruebas".

Events of the other mode than the key in force are never applied (a
test payment cannot activate a plan while live keys are in force).

### Online payments of the salons (Stripe Connect)

Each salon connects its own Stripe account from Ajustes > Cobros online
(direct charges: the money goes to the salon's account, KiraRoom keeps
no key of it). Stripe reports changes of those accounts to a SECOND
webhook, apart from the platform's own:

1. In Stripe (each mode) > Developers > Webhooks > Add endpoint, type
   **"Connected accounts"**, URL
   `https://api.kiraroom.net/api/v1/webhooks/stripe-connect`, events
   `account.updated`, `account.application.deauthorized`,
   `checkout.session.completed`, `checkout.session.expired`,
   `charge.refunded`, `charge.dispute.created` and `charge.dispute.closed`.
2. Paste its signing secret in the platform console (Ajustes > Stripe >
   "Webhook de cuentas conectadas"), in the field of that mode. The two
   secrets (test, live) are kept apart and do not swap when the mode
   switches.
3. Without the secret the endpoint answers 503 (Stripe retries) and
   processes nothing; unsigned events are never processed. Without the
   webhook, salons can still connect, but their status only updates when
   they press "Comprobar el estado".
4. A salon that disconnects KiraRoom from its Stripe Dashboard is cleared
   (`account.application.deauthorized`) and can connect again.

#### Paying when booking: what happens to the money

The client pays on the salon's own Stripe account (direct charge, no
commission). The booking is held (pending, slot occupied) until Stripe
reports the payment; unpaid holds are released (36 min, swept every 5 min,
asking Stripe first). A payment for a booking that no longer exists is
refunded in full automatically.

- **Cancelling a paid booking refunds the online payment in full** (the
  client from her link, outside the salon's notice hours; the salon from
  the panel; the 48 h pending-expiry job). The panel's cancel dialog shows
  what she paid and a tick *No devolver el pago* for a late cancellation the
  salon charges for. Marking a **no-show** keeps the payment. Inside the
  notice hours the link does not cancel: the salon decides.
- Refunds are made on Stripe first and then recorded (Refund with
  `stripeRefundId`, Payment, appointment `amountPaid`, loyalty, commissions).
  If Stripe fails the cancellation stands, the error is logged
  (`could NOT be refunded, do it from Pagos`) and the salon can refund it
  from Pagos. A refund made in the salon's own Stripe Dashboard is recorded
  by `charge.refunded`, never twice.
- A booking that is held for payment and expires unpaid leaves no empty client
  behind: the client made together with that booking is removed with it, but
  only if it has nothing else (no visit, payment, notes, consent form, import
  source), so a client who already existed is never touched.
- The platform's Stripe secret key may be a standard key (`sk_`) or a
  restricted one (`rk_`). A restricted key must allow what KiraRoom does:
  Connect (accounts and account links), Checkout sessions, refunds and
  webhook reads; a missing permission shows as a Stripe permission error, not
  as an invalid key. A standard key avoids that.
- Panel: Ajustes > Cobros online shows the last 30 days (taken, given back,
  kept, disputes) from KiraRoom's own records (`GET /payments/connect/summary`).
- The held-slot time (about 36 minutes) is not configurable: Stripe does not
  allow a Checkout page to last less than 30 minutes, so it cannot be shorter.
- Caja charges only what is left: an appointment's `amountPaid` includes the
  online payment, and a fully prepaid one is already paid.
- A refund Stripe refuses on cancellation is not silent: the owners and admins
  get a panel notification and an email (OnlinePaymentAlertsService), and the
  cancel response carries `onlineRefund.failed` (a toast in the panel).
- Disputes (chargebacks): `charge.dispute.created` / `.closed` mark the payment
  (`metadata.dispute`) and tell the salon, with the date to answer by. The
  salon answers them in its own Stripe Dashboard; KiraRoom does not submit
  evidence.

## First deploy: creating the platform owner

A fresh database has no users, so nobody can sign in to the SaaS console. After
the stack is up and `migrate deploy` has created the schema:

, a `!` or a
backslash to arrive as something other than what you typed, which produces a
stored password that does not match the one you believe you set. That is not
hypothetical: it is the likeliest explanation for the first platform owner
account on this VPS refusing a password that had just been set.

Use single quotes around the password so the local shell leaves it alone. Only a
trailing newline is stripped; nothing else about it is altered.

`SAAS_OWNER_PASSWORD` still works for a local dev database, where none of the
above matters.

It creates the `platform` tenant and one `saas_owner` user, and is idempotent —
re-running it resets that user's password rather than duplicating the account. It
also clears `loginAttempts` and `lockedUntil`, because re-seeding is how you
recover from a lost password and the lockout is enforced (see **Failure: locked
out of the SaaS console**).

Two things it refuses to do: run without both variables, and accept the old
placeholder values that used to be hardcoded (`saasadmin@example.com` /
`YourSecurePassword123!`). `saas_owner` reads across every tenant on the
platform, so it does not get a default password.

**Not** `npx ts-node prisma/seed-saas-owner.ts`: ts-node and typescript are
devDependencies and are not in the production image, so npx tries to fetch
ts-node from the network and then fails on the missing typescript. The script is
compiled into `dist/` precisely so plain `node` can run it.

Note that `docker exec -e` puts the password in the host's process list while it
runs, and in your shell history. Pick it accordingly.

## PagerDuty-equivalent (zero-budget)

Until revenue justifies PagerDuty (€21/user/mo), use:

1. **Uptime Kuma** at `https://kuma.kiraroom.net` with Telegram webhook
   alerts. The Telegram bot pings your phone within 30 seconds of a
   failed health probe.
2. **Critical probes** (every 60s):
   - `GET https://api.kiraroom.net/api/v1/ping` — API health
   - `POST https://api.kiraroom.net/api/v1/auth/login` with test
     credentials — auth + DB health
3. **Warning probes** (every 5min):
   - `GET https://app.kiraroom.net` — dashboard loads
   - `GET https://api.kiraroom.net/api/v1/invoices` — fiscal dispatch reachable

### What emails the platform owner (audit 8 D6, D7, D15)

| Source | What | Configured by |
| --- | --- | --- |
| Backend (OpsAlertService) | AEAT / TicketBAI / SII rejections, scheduled jobs that throw, more permanent bounces (20) or spam complaints (3) in a day than the threshold. One email per kind per hour. | `OPS_ALERT_EMAIL` (else `FOUNDER_EMAIL`, else admin@kiraroom.net), `OPS_ALERT_BOUNCES_PER_DAY`, `OPS_ALERT_COMPLAINTS_PER_DAY` |
| GlitchTip | Every 5xx and unexpected exception (SentryExceptionFilter) and failed jobs | `SENTRY_DSN` on the backend; GlitchTip's own emails via `GLITCHTIP_EMAIL_URL` |
| Alertmanager | The Prometheus rules in ops/prometheus/rules (API down, no inbound messages, outbound failures, gate) | docker-compose.observability.yml: `ALERTMANAGER_SMTP_PASSWORD` (the Resend API key), `OPS_ALERT_EMAIL`, `ALERTMANAGER_FROM` (a sender on a domain verified in Resend; default `EMAIL_FROM`, else `noreply@kiraroom.net`) |
| Uptime Kuma | The probes above | Its own UI (Telegram or email notification) |

To activate the observability part on the server, next to
docker-compose.observability.yml:

1. Set `METRICS_SCRAPE_TOKEN` (same value as the backend) and
   `ALERTMANAGER_SMTP_PASSWORD`; optionally `OPS_ALERT_EMAIL`,
   `ALERTMANAGER_FROM`, `GLITCHTIP_HOST`, `GLITCHTIP_EMAIL_URL`.
2. `docker compose -f docker-compose.observability.yml up -d` (pulls
   `louislam/uptime-kuma:1` and `prom/alertmanager:v0.27.0`).
3. Check that `http://localhost:9090/targets` shows kiraroom-backend UP (the
   token is read from a file now) and `/alerts` lists the 4 rules.
4. Send a test alert and confirm it reaches the inbox:
   `docker exec kira-alertmanager amtool alert add test severity=warning --alertmanager.url=http://localhost:9093`.

## Operational runbooks

### Failure: API down (no response on /api/v1/ping)

**First, check for the unhealthy-container trap.** Traefik skips containers
whose healthcheck is failing, so an unhealthy backend produces a 404 served
with `CN=TRAEFIK DEFAULT CERT` rather than a 502 — it looks like a TLS or DNS
problem and is neither. Confirm with:

```bash
docker ps -a | grep kiraroom-backend-prod
curl -sk -o /dev/null -w "%{http_code}\n" https://api.kiraroom.net/api/v1/ping
echo | openssl s_client -connect api.kiraroom.net:443 2>/dev/null | openssl x509 -noout -issuer
```

An `Up (unhealthy)` container plus a `TRAEFIK DEFAULT CERT` issuer means the
router was never registered. The container is running; the probe is what
failed.

This happened in September 2026: `/api/v1/ping` was not `@Public()`, so the
global JWT guard answered 401, `wget --spider` treated that as failure, and the
API was unreachable for three days while the process itself was perfectly
healthy. `health-endpoint-public.l4.spec.ts` now guards against it.

1. SSH into the VPS as `kiraroom` (`ssh kiraroom@<vps-ip>`).
2. `docker ps -a` — is the backend container running? Look for
   `kiraroom-backend-prod` with status `Up (healthy)`. If `Restarting`,
   see step 3.
3. `docker logs --tail 200 kiraroom-backend-prod` for the crash reason.
4. If it's a known crash, restart: `docker compose -f /opt/kiraroom/docker-compose.prod.yml --env-file /opt/kiraroom/.env.production up -d backend`.
5. If it's a restart loop, check the database: `docker ps -a` for
   `kiraroom-postgres-prod` status, then `docker logs --tail 100 kiraroom-postgres-prod`.
6. If the database is down, `docker compose -f /opt/kiraroom/docker-compose.prod.yml --env-file /opt/kiraroom/.env.production up -d postgres`, then the backend.
7. If PostgreSQL won't start, check disk space (`df -h`) and `pg_wal/`.

### Failure: Database disk full

1. SSH into the DB host.
2. `df -h` — find which partition is full (usually `/var/lib/postgresql`).
3. `du -sh /var/lib/postgresql/* | sort -h | tail -10` — find big files.
4. If WAL archive is the culprit, ship older segments to backup
   storage: `rsync -avz --remove-source-files /wal-archive/ backup@host:/wal-archive/`.
5. If `pg_dump` files are huge, prune anything older than 30 days
   (the backup script already does this, so this is rare).
6. `VACUUM FULL pg_catalog.pg_attribute;` if the system catalogs are
   bloated (Postgres 13+ usually self-manages).

### Failure: locked out of the SaaS console

Five consecutive failed passwords lock an account for 30 minutes.
`AuthService.login` writes `lockedUntil` and, since SEC-8, honours it — before
that the column filled up and was never read, so the lockout stopped nobody.

Check state without touching credentials:

```bash
docker exec kiraroom-postgres-prod psql -U kiraroom -d kiraroom -c \
  'SELECT role, "isActive", "loginAttempts", "lockedUntil" FROM users;'
```

Then either wait out the 30 minutes, or re-seed the owner (above), which sets a
new password and clears the counter and the lock in one step.

Do **not** clear `lockedUntil` by hand as a matter of routine: if you did not
cause the failed attempts, someone else is guessing, and the lock is the only
thing slowing them down. The global throttle allows 100 requests a minute, which
is not a brute-force defence on its own.

### Failure: JWT secret leaked (rotate)

This is the **worst-case scenario**. Treat as SEV1.

1. Generate a new 32-byte secret: `openssl rand -base64 32`.
2. SSH into the VPS as `kiraroom`. Edit `/opt/kiraroom/.env.production`
   and replace `JWT_SECRET=...` with the new value.
3. `cd /opt/kiraroom && docker compose -f docker-compose.prod.yml --env-file .env.production up -d backend`.
4. All existing JWTs are now invalid. Users will be forced to log in
   again (a fresh token is issued from `POST /auth/login`).
5. Audit `audit_logs` for any unusual activity in the previous hours.
6. Consider rotating other secrets too (OAUTH_STATE_SECRET, etc.).
   META_TOKEN_ENCRYPTION_KEY only with the re-encryption script: see
   "Rotating META_TOKEN_ENCRYPTION_KEY".
7. Document the incident in a post-mortem at `docs/post-mortems/`.

### Design note: `POST /auth/impersonate` is intentionally `@Public()`

**SEC-4.** This endpoint lives at
`packages/backend/src/auth/auth.controller.ts:44` and carries the
`@Public()` decorator. Future engineers will see `@Public()` on a
clearly sensitive route and assume it's a bug. **It is not — do not
"fix" it.** This section is the canonical explanation.

**Why it's `@Public()`:** the SaaS owner's 60-second impersonation JWT
*is* the auth credential. It is minted by
`POST /saas/tenants/:id/launch` (SaaS owner authenticated), handed to
the browser, and posted once to `/auth/impersonate` to be exchanged for
a real tenant-owner session. There is no other credential the browser
has at that point — no cookie, no bearer header.

**Why removing the decorator would break the flow:** if the route
required the standard `JwtAuthGuard`, the browser would need a valid
tenant-owner JWT before calling it — which is exactly what we're trying
to mint. Chicken-and-egg.

**Why the open exposure is bounded:** `AuthService.impersonate()`
(`packages/backend/src/auth/auth.service.ts:336-385`) re-validates the
incoming token internally:

- Signature verified with `ignoreExpiration: false`.
- `payload.aud === IMPERSONATION_AUDIENCE` asserted.
- Payload must carry `impersonate.tenantId`, `impersonate.ownerId`,
  and a `jti` (used for single-use enforcement via the
  `used_impersonation_tokens` table).
- Target tenant owner must exist and be active.
- TTL hard-capped at 60s (`IMPERSONATION_TTL_SECONDS` in
  `saas.constants.ts`).

Every successful call writes an `audit_logs` row
(`action: 'saas.impersonate'`, `actorId` = SaaS owner, `tenantId` =
impersonated tenant). The dashboard renders a persistent red banner
while impersonation is active.

**Acceptance criteria for "fixing" this in the future:** any change
must keep all four guards above intact AND keep the per-call audit
log. If a PR removes `@Public()` without satisfying those, **block
the PR** and link to this section.

Full impersonation flow (end-to-end): `docs/saas-admin-runbook.md`
§5.

### Failure: GDPR export request (right of access, Art. 15 RGPD)

1. SaaS owner calls `POST /api/v1/saas/tenants/:id/export` (or uses the
   SaaS admin UI).
2. The response is a JSON envelope containing a base64-encoded gzip
   bundle of every model that references the tenant.
3. Decode + decompress in one step:
   ```bash
   cat export.json | jq -r '.data' | base64 -d | gunzip > tenant-export.json
   ```
4. Forward `tenant-export.json` to the customer within **30 days** of
   the request (Art. 12(3) RGPD).
5. The `GdprRequest` row has `status=completed` for the audit trail.

### Failure: GDPR erasure request (right to be forgotten, Art. 17)

1. SaaS owner calls `POST /api/v1/saas/tenants/:id/anonymize`.
2. The endpoint soft-replaces PII fields with `[anonymized]` placeholders.
   Invoice records are **preserved** for fiscal compliance (4-year
   retention under Art. 66 RGGI) but their recipient data is anonymized.
3. After completion, the `Tenant.deletedAt` is set to `now()`.
4. Read-only access remains for 30 days to allow data export.
5. After 60 days of inactivity, the PII is fully purged from backups via
   the next backup cycle.
6. Document the request in the `GdprRequest` audit row.

### Failure: Stripe webhooks returning 503

**SEC-3.** If Stripe's dashboard starts showing redeliveries against
`https://api.kiraroom.net/api/v1/webhooks/stripe`, the runtime guard
in `WebhooksController.handleStripeWebhook()` is doing its job:

- **Missing `STRIPE_WEBHOOK_SECRET` in production** → 503
  (`SERVICE_UNAVAILABLE`). The startup check in `main.ts`
  (`assertStripeWebhookConfig`) should prevent this from ever
  happening — if it does, the config drifted after boot (someone
  edited `.env` without restarting, or the secret rotation script
  failed).
- **Missing `stripe-signature` header in production** → 503. A
  signature-less webhook on a secret-configured endpoint is always
  operator error or an attacker — never process it.

**Recovery:**

1. SSH into the API host. Confirm `STRIPE_WEBHOOK_SECRET` matches the
   value in the Stripe dashboard (Developers → Webhooks → endpoint
   → Reveal signing secret). The value must start with `whsec_`.
2. If the secret was lost, click "Roll secret" in the Stripe
   dashboard, copy the new value, set it in
   `/opt/kiraroom/.env.production`, and
   `docker compose -f /opt/kiraroom/docker-compose.prod.yml --env-file /opt/kiraroom/.env.production up -d backend`.
3. Once the API is healthy, click "Resend" on the failed events in
   the Stripe dashboard (or wait for Stripe's automatic retry —
   intervals are 1m, 5m, 30m, 2h, 12h, 24h, 2d, 3d).

**Escape hatch** (do NOT use in production): setting
`ALLOW_UNVERIFIED_STRIPE_WEBHOOK=1` lets the endpoint accept
unsigned events. Only ever set this in a staging environment or in a
unit test runner.

### Failure: Fiscal dispatch failing (AEAT 5xx)

1. Check `GlitchTip` for the error rate spike. Filter by tag `fiscal`.
2. Most AEAT failures are transient. The retry queue handles 3 retries
   over 5min/30min/2h.
3. If failures persist >30 minutes:
   - Check `https://prewww2.aeat.es` status — AEAT might be down for
     maintenance (announced in advance).
   - Check the cert on file (`POST /invoices/certificates/list`) —
     has it expired? `notAfter` field is critical.
   - For TBAI, check `https://prewww.batuz.eus` status.
4. For permanent failures (AEAT 4xx), inspect the XML envelope stored
   in `Invoice.fiscalXml`. AEAT response usually contains an error code
   that pinpoints the schema issue.
5. Once root cause is fixed, trigger manual retry: `POST /invoices/:id/resend-fiscal`.

### Backups: how they run

The `postgres-backup` service (`ops/backup/backup.sh`, image
`kiraroom-backup:local`, built by `ops/deploy/build-images.sh`) runs once a
day at 03:15 UTC:

1. `pg_dump -Fc` of the whole database, checked with `pg_restore --list`;
2. encrypted with [age](https://age-encryption.org) to `BACKUP_AGE_RECIPIENT`,
   a **public** key: the server can encrypt but not decrypt;
3. kept in the `postgres_backups` volume for `BACKUP_RETENTION_DAYS` (14);
4. copied with rclone to `BACKUP_REMOTE` (any S3-compatible bucket: Backblaze
   B2, Cloudflare R2, Hetzner, Wasabi...), where every daily copy is kept 35
   days and the copy from the 1st of each month 400 days.

Without `BACKUP_AGE_RECIPIENT` or `BACKUP_REMOTE` the service still dumps
locally and logs a WARNING on every run. It never copies an unencrypted dump
off the server.

#### Setting it up (once)

1. On **your own machine**, not the server, create the key pair:
   ```bash
   docker run --rm --entrypoint age-keygen kiraroom-backup:local > kiraroom-backup.key
   # or, with age installed: age-keygen -o kiraroom-backup.key
   ```
   Keep `kiraroom-backup.key` offline (password manager plus a second copy).
   **Without it no backup can be read.** Its `# public key: age1...` line is
   the recipient.
2. Create a bucket and an access key limited to that bucket. If the provider
   offers object lock or versioning, turn it on: a stolen server key then
   cannot erase the history.
3. In the server's `.env`:
   ```bash
   BACKUP_AGE_RECIPIENT=age1...            # public key from step 1
   BACKUP_REMOTE=offsite:<bucket>/kiraroom
   BACKUP_S3_PROVIDER=Cloudflare            # or Backblaze, Wasabi, Other...
   BACKUP_S3_ENDPOINT=https://<account>.r2.cloudflarestorage.com
   BACKUP_S3_REGION=auto
   BACKUP_S3_ACCESS_KEY_ID=...
   BACKUP_S3_SECRET_ACCESS_KEY=...
   BACKUP_PING_URL=                         # optional: healthchecks.io-style URL hit after each success
   ```
4. Deploy, then run one backup and check it arrived:
   ```bash
   docker exec kiraroom-postgres-backup-prod kiraroom-backup once
   docker exec kiraroom-postgres-backup-prod sh -c 'rclone ls "$BACKUP_REMOTE"'
   ```

#### Restoring from the off-site backup

Works from any machine with Docker, the key file and the bucket credentials;
the server does not need to exist.

```bash
# 1. Fetch and decrypt the copy you want
rclone copy offsite:<bucket>/kiraroom/kiraroom-<stamp>.dump.age .
age -d -i kiraroom-backup.key -o kiraroom.dump kiraroom-<stamp>.dump.age

# 2. Restore into an EMPTY database (DESTRUCTIVE on a non-empty one)
pg_restore -h <host> -U kiraroom -d kiraroom --no-owner kiraroom.dump

# One table only (the reason for -Fc)
pg_restore -h <host> -U kiraroom -d kiraroom --no-owner -t clients kiraroom.dump
```

Local copies, on the server:

```bash
docker exec kiraroom-postgres-backup-prod ls -lh /backups
# Decrypt a local copy inside the container; the key goes in through stdin
# and is never written to the server.
docker exec -i kiraroom-postgres-backup-prod \
  age -d -i - -o /tmp/r.dump /backups/<file>.dump.age < kiraroom-backup.key
```

Point-in-time recovery (WAL archiving, `docs/wal-archiving.md`) is still
pending: with daily dumps, up to 24 hours of data can be lost.

### Failure: Backup fails to run

1. Read the service log: `docker logs kiraroom-postgres-backup-prod --tail 50`.
   Every failure logs `[backup] FAILED: <step>` (pg_dump, the
   pg_restore check, encryption or upload) and leaves no `.partial` file.
2. If nothing is logged at all, the container is not running:
   `docker ps -a | grep postgres-backup`, then `docker compose up -d postgres-backup`.
3. `FAILED: upload`: check the bucket credentials and endpoint with
   `docker exec kiraroom-postgres-backup-prod sh -c 'rclone lsd "$BACKUP_REMOTE"'`.
   The local copy was still made.
4. Disk full on the VPS: `df -h`, then prune manually:
   `docker exec kiraroom-postgres-backup-prod sh -c 'find /backups -name "kiraroom-*.dump*" -mtime +7 -delete'`.
5. `POSTGRES_PASSWORD` rotated in the backend env but not redeployed to this
   service: both read the same variable, so redeploy the whole compose file.

### Failure: TLS certificate expires

1. Check expiry: `echo | openssl s_client -connect api.kiraroom.net:443 -servername api.kiraroom.net 2>/dev/null | openssl x509 -noout -enddate`.
2. Renew via Let's Encrypt. The `kiraroom-certbot` sidecar in
   `docker-compose.prod.yml` renews every 12 h and writes to
   `/etc/letsencrypt/`, which nginx reads. To force a renewal:
   `docker exec kiraroom-certbot certbot renew --force-renewal`.
3. Reload nginx to pick up the new cert:
   `docker exec kiraroom-nginx-prod nginx -s reload`.
4. Verify: `curl -I https://api.kiraroom.net/api/v1/ping`.

## Quarterly restore drill

Required by the zero-budget launch roadmap (Workstream 1.3):

1. **Schedule** a 2-hour calendar block.
2. Stop the running API.
3. **Restore** the most recent backup to a **fresh staging DB** using
   `scripts/restore.sh`. Do NOT restore to production.
4. Run `npm test` against the staging DB to verify consistency.
5. **Time the restore**. This is the documented RTO. Update this runbook
   with the new figure.
6. If the drill reveals issues, fix them before the next backup window
   opens (within 24 hours).

The first drill is scheduled during the zero-budget launch (Day 7 of
Sprint 1).

### Restore drill log

| Date | DB size | Restore wall-clock | RTO (target ≤ 30 min) | Tester | Issues found |
|---|---|---|---|---|---|
| _PENDING — first drill, Day 7 of Sprint 1_ | — | — | **TBD** | — | — |

> **Action item**: execute the first drill, fill the row above, and
> commit the result. Until then, **RTO is unverified** — treat the
> 30-minute target as a hypothesis, not a guarantee.

## Deployment

Every deploy follows this checklist:

- [ ] All env vars set in production `.env`
- [ ] Database migrations applied: `npm run db:push` (or `prisma migrate deploy` once we have migrations)
- [ ] JWT_SECRET + META_TOKEN_ENCRYPTION_KEY are 32+ byte random values
- [ ] CORS_ALLOWED_ORIGINS is set to specific origins (NOT wildcard)
- [ ] `NODE_ENV=production`
- [ ] `npm run build` produces no warnings
- [ ] `npm test` passes
- [ ] Healthcheck responds 200

## When things go really wrong

### Post-mortem template (blameless)

After any SEV1 (production outage, security incident, data loss):

1. **Within 24 hours**, schedule a post-mortem meeting.
2. Use the template at `docs/post-mortems/template.md`.
3. Focus on **systems and decisions**, not individuals. The question is
   "what did the system allow us to do?" not "who did this?"
4. Produce 3-5 actionable items with owners and deadlines.
5. Track them in the issue tracker. They are not optional.

### When to escalate

- **SEV1** (production down, data loss, security incident with user
  data exposure): page the on-call engineer immediately. Notify affected
  customers within 1 hour.
- **SEV2** (degraded service, non-critical error rate spike): email the
  team. Notify customers within 24 hours.
- **SEV3** (minor bug, cosmetic, performance regression): ticket in the
  backlog. Fix in the next sprint.

## Useful one-liners

```bash
# Check API logs for a specific tenant
docker logs kiraroom-backend-prod --since 1h 2>&1 | grep "tenant=<TENANT_ID>"

# Watch the fiscal dispatch queue
docker exec kiraroom-redis-prod redis-cli LLEN bull:fiscal-dispatch:waiting

# Tail all errors from the last 5 minutes
docker logs kiraroom-backend-prod --since 5m 2>&1 | grep -i error

# Confirm a tenant's fiscal mode is set correctly
docker exec kiraroom-postgres-prod psql -U kiraroom kiraroom \
  -c "SELECT id, fiscal_mode, fiscal_settings->'tenantNif' FROM tenants WHERE id = '<TENANT_ID>';"
```
