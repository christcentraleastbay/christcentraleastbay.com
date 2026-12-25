# Scheduled rebuild Worker

Calls the site's Workers Builds deploy hook every three hours, so that what
the site works out when it is built (the latest sermon, the newest
announcements, the coming Sundays, the service times) does not go stale. It
looks at nothing first: every run starts a build. The schedule is
`triggers.crons` in `wrangler.jsonc`, in UTC.

It also posts to Slack when a build of the site fails, since a failed build
deploys nothing and would otherwise go unnoticed. See "Slack alerts" below.

It was once a monthly rebuild. The name stays, because renaming a deployed
Worker would break its setup.

## Deploying

**Nothing here is deployed by merging to `main`.** A change to this folder or
to its cron triggers is live only after:

```bash
cd workers/monthly-rebuild
npx wrangler deploy
```

Until then the Worker that was deployed last goes on as it was.

## One-time setup

1. **Create the deploy hook.** In the Cloudflare dashboard: Workers & Pages >
   `christcentraleastbay` > Settings > Builds > Deploy Hooks. Name it
   `monthly-rebuild`, choose the `main` branch, and copy the URL.
2. **Deploy this Worker** (above).
3. **Store the hook URL as a secret**: `npx wrangler secret put DEPLOY_HOOK_URL`.

Never put the hook URL in code or config: anyone who has it can start builds.
If it leaks, delete the hook in the dashboard, create a new one, and store it
again.

## Slack alerts

Workers Builds writes each failed build of the site to a queue, and this
Worker reads the queue and posts to a Slack channel. Only a failed build of
`main` is posted: a preview build for a pull request is reported on the pull
request. A failure that lasts is posted each time a build fails, every three
hours, until it is fixed.

Three things in Cloudflare and one in Slack make it work. The first two were
made once, in December 2026, and are listed so that they can be made again:

1. **The queue**, `christcentraleastbay-build-events`
   (`npx wrangler queues create christcentraleastbay-build-events`). The name
   is in `wrangler.jsonc`, and the queue has to exist before this Worker is
   deployed.
2. **The event subscription** on that queue, in the dashboard under Queues >
   the queue > Subscriptions: source Workers Builds, Worker
   `christcentraleastbay`, event `build.failed`.
3. **A Slack incoming webhook** for the channel the alerts should go to. At
   <https://api.slack.com/apps>: Create New App > From scratch, then Incoming
   Webhooks > turn on > Add New Webhook to Workspace > choose the channel.
4. **The webhook's URL as a secret** on this Worker:
   `npx wrangler secret put SLACK_WEBHOOK_URL`, and paste it when asked.

Never put the webhook URL in code or config either: anyone who has it can
post to the channel. To change the channel, make a new webhook and store it
again.

To try it without breaking a build, send the queue a message shaped like a
failed build's (`failed()` in `test/rebuild.test.js` has the shape) from the
queue's page in the dashboard, under Messages > Send. The post should reach
the channel within a few seconds.

## Checking it works

- The Worker's logs (Workers & Pages > `christcentraleastbay-monthly-rebuild`)
  show a `Rebuild triggered` line for each run, and the site's build history
  shows the build it started.
- A new sermon or email that is still not on the site after three hours means
  the site's build is failing, which Slack should have said: see the build
  history, and "When a build fails for a feed" in the repository's README.
- A failed build with nothing in Slack: this Worker's logs say why. `Slack
  returned 404` means the webhook was removed, and `SLACK_WEBHOOK_URL secret
  is not set` that it was never stored.
- `npx wrangler dev --test-scheduled`, then `http://localhost:8787/__scheduled`,
  runs it. **With the real secret available locally (in `.dev.vars`, say),
  that starts a real production build.**

Eight builds a day is about 240 a month. Workers Builds counts build minutes
against the plan's monthly allowance; if that ever runs short, make the
interval longer in `wrangler.jsonc` and deploy again.

On the Workers Free plan an account has 5 cron triggers, of which this Worker
uses 2.

The January 31 trigger is for the 2027 schedule change. Cron has no year, so
it fires every January 31; remove it once that change has gone out.
