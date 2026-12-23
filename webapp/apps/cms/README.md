# clemii CMS

The `@clemii/cms` service manages blog posts for behu.sh: drafts, scheduling,
publishing, revisions and scoped API tokens. Articles are validated and rendered
with [`@clemii/article`](../../packages/article/AGENTS.md), the same contract the
website's static build uses. Design: see the PRD linked from
[the web workspace](../../README.md).

## Run locally

Start PostgreSQL, then from this directory:

```sh
export CMS_DATABASE_URL=postgresql://hush:hush@127.0.0.1:5432/cms
export CMS_MEDIA_DIR=.data/media             # images; production uses Cloudflare R2
bun run dev                                   # http://localhost:3100, migrates on start
bun run cms:token --name me --scopes posts:read,posts:write,posts:publish
```

The OpenAPI document is served at `/openapi.json` and committed in
`openapi/hush-cms.json`. Agents and scripts use it through
[`hush-cms`](../cms-cli/README.md), the CLI generated from it.

| Command | What it does |
| --- | --- |
| `bun run cms:token` | Creates a token and prints it once, for services such as the website build; people use `hush-cms auth login` |
| `bun run cms:import <dir>` | Imports Markdown articles and their images (the hush-seo format); safe to run again |
| `bun run cms:scheduler` | Long-running: publishes due posts every minute and keeps a daily backup (the `cms-scheduler` service) |
| `bun run cms:publish-due` | One publishing round, once, under the scheduler's lock (skips while a scheduler round runs) |
| `bun run cms:backup` | Backs up the database once and applies retention |
| `bun run cms:restore --target-url <url>` | Restores the newest (or `--key`) backup into a database; the live one needs `--overwrite-live` |
| `scripts/backup-drill.sh` | Proves backups: back up, restore into a fresh database, compare (CI runs it) |
| `bun run db:generate` | Writes a migration after a schema change |

## Failures and alerts

The scheduler tries an approved update or change set every minute while the
posts it links to are still going live. One refused (a linked post taken back or
deleted, the live post edited since) is tried again for 30 minutes, since moving
a post to another time unschedules it for a moment; then it fails, as does one
still waiting 14 days after its approval for a draft that goes live only once the
owner approves it. The admin and `hush-cms` show why, the scheduler stops
trying, and the owner approves it again or discards it. Set
`CMS_ALERT_WEBHOOK_URL` (a Slack incoming webhook, or a Discord webhook URL
ending in `/slack`) on the scheduler to get one message per failure, and one
per due post held for a link to a page that is not live, gathered into one
message per round. Delivery is best effort (at most once) and never holds up
publishing.

Deployment: [Coolify setup](docs/operations/coolify.md). Journeys:
[CMS journeys](docs/user-journeys/cms.md).

Licensed [AGPL-3.0-only](../../../LICENSE).
