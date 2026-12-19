# Deploy Insights on Coolify

Insights is one stateless application, `hush-insights`, at
`https://insights.clemii.com`: the server (`server/index.ts`) and the built
page in one image ([`Dockerfile`](../../Dockerfile)). It keeps no database
and no volume; it reads the CMS and the update counter over HTTPS. It runs
beside the CMS in the same Coolify project, in the CMS's shape
([CMS on Coolify](../../../cms/docs/operations/coolify.md)).

## 1. GitHub OAuth App

Its own app, so revoking it never touches the CMS sign-in.

**GitHub > Settings > Developer settings > OAuth Apps > New**:

- name `clemii Insights`
- homepage `https://insights.clemii.com`
- callback `https://insights.clemii.com/auth/github/callback`
- device flow off
- generate a client secret and copy it straight into Coolify (step 4); it
  never passes through Git, files or chat.

## 2. CMS tokens

Three tokens, one scope each, made in the `hush-cms-api` container (a one-off
**Execute Command** or **Terminal** in Coolify):

```sh
bun run cms:token --name insights-read --scopes analytics:read
bun run cms:token --name insights-links --scopes links:write
bun run cms:token --name insights-annotations --scopes annotations:write
```

Each prints its token once; paste it into the matching variable in step 4.
`analytics:read` reads numbers, links and annotations, never a post;
`links:write` makes, shortens and archives tracked links;
`annotations:write` changes annotations. The CMS deploy that brings these
scopes (migration `0027_insights`) must be live first. Revoke a token in the
CMS admin under **Settings > Integrations**.

## 3. DNS

In the Cloudflare zone `clemii.com`: **`insights`, type A, the app server's
address, proxied** (the same address as `cms.clemii.com`). With the `cf` CLI
(`cf auth whoami` first; `<zone>` from `cf zones list`):

```sh
cf dns records create -z <zone> --body '{"type":"A","name":"insights.clemii.com","content":"<app server address>","proxied":true,"ttl":1}'
```

The Hetzner firewall already admits only Cloudflare on 80 and 443.

## 4. The application

**New Resource** → **Git Repository (with GitHub App)** → server
`automation`, destination `hush` → `decentralfreedom/clemii`, branch `main`,
build pack **Dockerfile**. Then under **General**:

- name `hush-insights`
- Base Directory `/webapp`, Dockerfile Location `/apps/insights/Dockerfile`
- domain `https://insights.clemii.com`, port `3200`
- no **Ports Mappings**, **Custom Container Name** or custom IP (each turns the
  rolling update into stop-then-start)
- **Healthcheck**: HTTP `GET localhost:3200/health/ready`, expected 200,
  interval 5 s, timeout 3 s, retries 3, start period 10 s
- **Watch Paths**: `webapp/apps/insights/**`, `webapp/packages/links/**`,
  `webapp/packages/theme/**`, `webapp/package.json`, `webapp/bun.lock`;
  auto deploy on push

**Environment variables**, all runtime only (not build time); the secret ones
locked, Literal (no `$` interpolation). Names only here; values come from
GitHub, the CMS and a random generator, never from Git:

| Variable | Value | Secret |
| --- | --- | --- |
| `NODE_ENV` | `production` | no |
| `PORT` | `3200` | no |
| `INSIGHTS_PUBLIC_URL` | `https://insights.clemii.com` | no |
| `INSIGHTS_ADMIN_GITHUB_IDS` | the owner's numeric GitHub id (as `CMS_ADMIN_GITHUB_IDS`) | no |
| `INSIGHTS_GITHUB_CLIENT_ID` | from step 1 | no |
| `INSIGHTS_GITHUB_CLIENT_SECRET` | from step 1 | locked |
| `INSIGHTS_SESSION_SECRET` | `openssl rand -base64 48 \| tr '+/' '-_' \| tr -d '='` | locked |
| `INSIGHTS_CMS_URL` | `https://cms.clemii.com` | no |
| `INSIGHTS_CMS_READ_TOKEN` | `insights-read` from step 2 | locked |
| `INSIGHTS_CMS_LINKS_TOKEN` | `insights-links` from step 2 | locked |
| `INSIGHTS_CMS_ANNOTATIONS_TOKEN` | `insights-annotations` from step 2 | locked |
| `INSIGHTS_COUNTER_URL`, `INSIGHTS_COUNTER_TOKEN` | the update counter's address and its read token, once it is live; leave both unset until then | token locked |

The server refuses to start with a missing or malformed variable and names
it (never its value). At start it asks the CMS (`GET /v1/me`) which scopes
each token carries and stays not ready (`/health/ready` 503, so Coolify keeps
the running version) until each has exactly its one scope; the log names the
variable that is wrong, such as a `posts:write` token in
`INSIGHTS_CMS_READ_TOKEN`, and the check repeats every 30 seconds. Rotating `INSIGHTS_SESSION_SECRET` signs every session
out; removing an id from `INSIGHTS_ADMIN_GITHUB_IDS` ends its sessions at the
next deploy.

## 5. Check

1. `curl -sI https://insights.clemii.com/` answers `401` with the sign-in
   page; `curl -s https://insights.clemii.com/api/v1/dashboard` answers
   `{"error":{"code":"unauthorized",…}}`; `/health/ready` answers 200.
2. Sign in at `https://insights.clemii.com`. Another GitHub account gets
   "This GitHub account may not use clemii Insights."
3. The dashboard's page views for a day match the CMS's Analytics for that
   US Pacific day; until the counter is configured its blocks say "No data yet".
4. Make a test link on **Links**, open its short link, archive it; the CMS
   admin's **Settings > History** lists both under `token:insights-links`.

Protect the allowed GitHub account with a passkey or two-factor
authentication: Insights inherits its sign-in.
