# Scheduled rebuild Worker

Calls the site's Workers Builds deploy hook twice a week and on January 31
to keep the latest sermon, announcements, coming Sundays and service times
up to date. Every three hours it also checks whether a failed build needs
another try.

It also posts to Slack when a build of the site fails, since a failed build
deploys nothing and would otherwise go unnoticed, and quotes the first error
in the build's log if it has been given a token to read the log with. With
the same token it posts again when a build succeeds after ones that failed.
See "Slack alerts" below.

It was once a monthly rebuild. The name stays, because renaming a deployed
Worker would break its setup.

## The schedule

`triggers.crons` in `wrangler.jsonc`, in UTC. UTC keeps no daylight saving
time, so each weekly run is an hour later by Berkeley's clocks in summer.

| Cron | In Berkeley | What it is for |
| --- | --- | --- |
| `0 0 * * MON` | Sunday, 4 PM PST or 5 PM PDT | The recording of that morning's service, if it is in the YouTube playlist by then. It also moves the Visit page's calendar files and structured data on to the next Sunday. |
| `0 22 * * WED` | Wednesday, 2 PM PST or 3 PM PDT | The week's email. Recent ones were sent on Wednesday between 9:19 AM and 12:52 PM Pacific. |
| `0 9 31 1 *` | January 31, 1 AM PST | The change to two services on Sunday, January 31, 2027. Cron has no year, so it fires every January 31. Remove it once that change has gone out. |
| `37 */3 * * *` | Every three hours, at 37 minutes past the hour | Retry only if the latest build of `main` failed. |

The Sunday, Wednesday and January 31 triggers always call the deploy hook,
even if the Worker cannot read the build history. A recording posted after
Sunday's successful build usually waits until Wednesday afternoon. An email
sent on Thursday waits until Sunday afternoon. To have either sooner, rerun
the latest build of `main` from the Cloudflare dashboard. If they keep coming
late, move the hour in `wrangler.jsonc` and deploy again.

### Automatic retries

At 00:37, 03:37, 06:37 and so on in UTC, the Worker reads the site's last
100 builds from the Workers Builds API, newest first. It ignores previews
and looks at the first build of `main`, whether started by a push, the timer
or by hand. Only `fail` and `terminated` start another build, the same outcomes
that count as failures for Slack. A queued or running build, a success, a
cancellation or a skipped build stops the search even if an older build failed.

Scheduled events have no queue message with `metadata.accountId`. The account
ID comes from `vars.CLOUDFLARE_ACCOUNT_ID` in `wrangler.jsonc`. The Worker
uses the same `CLOUDFLARE_API_TOKEN` secret as the [Slack alerts](#the-error-from-the-builds-log).
If either is missing, the list cannot be read within ten seconds, or it
contains no build of `main`, the Worker logs a warning and skips the retry.
Keep `RETRY_CRON` in `src/index.js` in sync with the three-hour expression
in `wrangler.jsonc`.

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
3. **Store the hook URL as a secret** with `npx wrangler secret put DEPLOY_HOOK_URL`.
4. **Enable retries** with the [Builds read token](#the-error-from-the-builds-log).
   If the Worker already quotes build errors in Slack, it already has the token.

Never put the hook URL in code or config: anyone who has it can start builds.
If it leaks, delete the hook in the dashboard, create a new one, and store it
again.

## Slack alerts

Workers Builds writes each build of the site that fails or succeeds to a
queue, and this Worker reads the queue and posts to a Slack channel. Only
builds of `main` are posted: a preview build for a pull request is reported on
the pull request. Each failed retry also posts a failure, so a lasting problem
can send an alert every three hours. The first build that succeeds after a
failure is posted too (see "When the build works again"). Ordinary successes
post nothing.

Three things in Cloudflare and one in Slack make it work. The first two were
made once, in December 2026, and are listed so that they can be made again:

1. **The queue**, `christcentraleastbay-build-events`
   (`npx wrangler queues create christcentraleastbay-build-events`). The name
   is in `wrangler.jsonc`, and the queue has to exist before this Worker is
   deployed.
2. **The event subscription** on that queue, in the dashboard under Queues >
   the queue > Subscriptions: source Workers Builds, Worker
   `christcentraleastbay`, events `build.failed` and `build.succeeded`.
   Without `build.succeeded` the failures are posted and the recoveries are
   not.
3. **A Slack incoming webhook** for the channel the alerts should go to. At
   <https://api.slack.com/apps>: Create New App > From scratch, then Incoming
   Webhooks > turn on > Add New Webhook to Workspace > choose the channel.
4. **The webhook's URL as a secret** on this Worker:
   `npx wrangler secret put SLACK_WEBHOOK_URL`, and paste it when asked.

Never put the webhook URL in code or config either: anyone who has it can
post to the channel. To change the channel, make a new webhook and store it
again.

### The error from the build's log

The event on the queue says which build failed and not why. With one more
secret, `CLOUDFLARE_API_TOKEN`, the Worker reads the build's log from
Cloudflare's Workers Builds API before it posts, and quotes the first error in
it under the link to the log: at most six lines and 700 characters, without
the stack trace. A log with no line that reads as an error gives its last
line, which is Workers Builds' own verdict (`Build was timed out`).

With no token, a token Cloudflare refuses, or a log that has not been read
within ten seconds, the failure alert still goes out with the link and without
the quote. A missing or invalid token also stops automatic retries and
recovery posts.

1. **Create a user-owned API token**: My Profile > API Tokens > Create Token >
   Create Custom Token. **Not an account-owned one** (Manage Account > Account
   API Tokens): the Builds API acts for a user, and answers `Invalid token` to
   an account-owned token whatever its permissions.
   - Permissions: Account > **Workers Builds Configuration** > **Read**
     (the API's own name for it is `Workers CI Read`). Nothing else.
   - Account Resources: the account the site's Worker is in.
2. **Store it as a secret** on this Worker:
   `npx wrangler secret put CLOUDFLARE_API_TOKEN`.

Never put the token in code or config: anyone who has it can read the
account's build settings and logs. It is the token of whoever made it, and
stops working if they leave the account, or roll or delete it. The alerts go
on without the quote, and this Worker's logs say so (below). Make a new token
and store it again.

What is quoted is whatever the build printed, and the channel sees it. The
site's build reads public feeds and has no secrets to print.

### When the build works again

A build of `main` that succeeds after one or more that failed is posted with
a green circle: that the build succeeded, after how many failed builds, what
started it, and links to its log and to the site. A build that succeeds after
one that succeeded posts nothing.

The Worker keeps no record of earlier builds. For each successful build of
`main` it asks Cloudflare's Workers Builds API for the site's last 100 builds
(by the site Worker's tag, `SITE_TAG` in `src/index.js`) and counts back from
this one:

- Only builds of `main` count. Preview builds are passed over, whether they
  failed or succeeded.
- Builds are taken in the order they finished, which is the order Slack heard
  of them in.
- A build that was cancelled or skipped, or is still running, is passed over.
- If all the builds of `main` in those 100 failed, and the site has older
  builds, the post says "at least" that many.

This needs `CLOUDFLARE_API_TOKEN`, the same token and permission as the quote
from the log. Unlike the quote, it cannot be done without: with no token, a
token Cloudflare refuses, a list that has not been read within ten seconds, or
a list that does not have this build in it as a finished, successful build of
`main`, nothing is posted and this Worker's logs say why (below). The message
is not tried again. Better no post than a recovery that did not happen.

### Trying it

To try it without breaking a build, send the queue a message shaped like a
failed build's (`failed()` in `test/rebuild.test.js` has the shape) from the
queue's page in the dashboard, under Messages > Send. The post should reach
the channel within a few seconds. A made-up build has no log, so that post has
no quote, and the Worker's logs say `Cloudflare returned 404`. For the quote,
give the message the account's ID as `accountId` and, as `buildUuid`, a build
that did fail: both are in the address of the build's page in the dashboard.

For the recovery post, send a message shaped like a successful build's
(`succeeded()` in the same file) with the account's ID and, as `buildUuid`, a
build of `main` in the site's build history that succeeded straight after one
that failed. It has to be among the last 100 builds. Any other build posts
nothing, which is right.

## Checking it works

- The Worker's logs (Workers & Pages > `christcentraleastbay-monthly-rebuild`)
  show `Rebuild triggered` when the deploy hook accepts a request. A three-hour
  check that finds a healthy or running build is quiet. If it cannot check,
  look for `skipping retry` and the reason in the same line.
- A new sermon or email that is not on the site: either it came after the
  run that was to pick it up (see "The schedule"), or that run's build
  failed, which Slack should have said: see the build history, and "When a
  build fails for a feed" in the repository's README.
- A failed build with nothing in Slack: this Worker's logs say why. `Slack
  returned 404` means the webhook was removed, and `SLACK_WEBHOOK_URL secret
  is not set` that it was never stored.
- An alert in Slack with no error quoted: this Worker's logs have a `Could not
  read the log of build ...` line that says why. `Cloudflare returned 401` or
  `403`, or `Invalid token`, means the token was deleted, has expired, lacks
  the permission, or is account-owned; `TimeoutError` that Cloudflare took
  longer than ten seconds. No such line means that `CLOUDFLARE_API_TOKEN` was
  never stored.
- A build that succeeded after failed ones, with nothing in Slack: this
  Worker's logs have a line ending `so Slack is not told whether build ...
  succeeded after failed builds` that says why. `CLOUDFLARE_API_TOKEN secret
  is not set` means the token was never stored; `Could not list the site's
  builds`, with `Cloudflare returned 401` or `403`, `Invalid token` or
  `TimeoutError`, means the same as for the log above. No such line, and no
  `Told Slack` line either, means the queue is not subscribed to
  `build.succeeded`, or this Worker has not been deployed since it learned to
  post recoveries.
- `npx wrangler dev --test-scheduled`, then `http://localhost:8787/__scheduled`,
  runs it. **With the real secret available locally (in `.dev.vars`, say),
  that starts a real production build.**

Two builds a week is about nine a month. Checking the list starts no build
on a healthy site. Each retry uses build minutes just like a regular build.

On the Workers Free plan an account has 5 cron triggers, of which this Worker
uses 4, and 3 once the January 31 trigger is removed.
