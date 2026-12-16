# Scheduled rebuild Worker

Some of the site's content is worked out when the site is built: the home page
and the This Week page show the announcement graphics from the newest email in
the Mailchimp archive as a carousel (or list the recent emails when that email
has no graphics), the home page and the Sermons page show the latest sermon
from the YouTube channel, and the Visit page's structured data (read by search
engines, not shown on the page) lists the next 12 Sundays as events. If nobody
pushes to `main` for a while, these go stale. This small Worker runs on Cron
Triggers and calls the site's Workers Builds deploy hook, which rebuilds and
deploys `main`.

It began as a monthly rebuild. It now checks for new content every hour and
rebuilds once a week whatever has happened. The folder and the Worker are
still named `monthly-rebuild` because renaming a deployed Worker would break
its setup.

Cron times are UTC. It runs:

- **Every hour at 37 minutes past** (`37 * * * *`): the content check. It
  rebuilds the site only if the newest sermon recording or the newest
  announcement is not on the live home page yet, so a new one normally
  appears within about an hour of being published. Most hours it finds
  nothing new and does nothing. See "How the hourly check works" below.
- **Every Thursday at 04:00 UTC** (`0 4 * * THU`), which is Wednesday evening in
  the Bay Area (8 PM PST, 9 PM PDT): always rebuilds. This is the safety net.
  It picks up anything the hourly check missed or cannot see, and it keeps
  the Sunday dates (the next 12 Sundays in the Visit page's structured data)
  current, so no separate monthly rebuild is needed.
- **January 31 at 09:00 UTC** (`0 9 31 1 *`): always rebuilds, so the site is
  rebuilt early on Sunday, January 31, 2027, the day the church moves to two
  services. The build date decides which service times the site shows (see
  "Service schedule changes" in the root README). Cron has no year field, so
  this trigger also fires every later January 31. That is one extra, harmless
  rebuild a year, and the trigger can be removed once the 2027 change has
  gone out.

The Worker tells the two kinds of trigger apart by the cron expression itself.
A `*` in the hour field (the second field) means a content check. A fixed
hour means a rebuild every time it fires.

**New or changed cron triggers, and any change to the code in this folder,
only take effect after this Worker is redeployed** (`npx wrangler deploy` in
this folder). Merging to `main` does not redeploy it.

It is its own Worker, separate from the site. The site's build still uses the
root `wrangler.jsonc` and is unaffected by this folder.

## How the hourly check works

1. It reads the YouTube channel feed and the Mailchimp archive feed, the same
   two feeds the site reads when it is built, and picks the newest sermon
   recording and the newest announcement by the site's own rules. For a
   sermon that means a title like `2026-12-06 Sunday Service`, with the
   newest date in a title winning. For an announcement it means the most
   recently sent email with a `mailchi.mp` link.
2. It reads the live home page, `https://www.christcentraleastbay.com/`, and
   looks for the sermon's YouTube video ID and the announcement's link in it.
   The request asks for an uncached copy and adds a query string that is new
   on every run (the site ignores it), so it sees the page as it is now.
3. If either one is missing, it calls the deploy hook.

A failure never causes a rebuild. If a feed cannot be read (after one more
try) or holds nothing usable, that feed is left out of the check, and the
other one is still checked on its own. If the live page cannot be read, or
comes back cut off, the run does nothing. Each read has a 10-second limit.
The next hour's run tries again.

The rules for picking the newest item are in `src/content-check.js`. They
repeat the ones in `src/data/sermons.ts` and `src/data/announcements.ts` at
the root of the repository, and import the two small helpers those files
share. **When the rules change in the site, change them here too**, and
redeploy this Worker.

The check only looks at the newest item of each kind. It does not notice an
announcement whose title was edited, an item that was deleted, or a change
further down the list. The weekly rebuild picks those up.

## The loop guard

A rebuild does not always put the missing item on the site. The build can
fail, or the site can leave the item out for a reason the Worker does not
reproduce. Left alone, the check would then rebuild the site every hour for
as long as that lasted. So a missing item gets a rebuild only:

- **while it is new**: its time in the feed (upload time for a sermon, send
  time for an announcement) is less than 3 hours old, or
- **on a retry run**: the runs in the hours 00, 06, 12 and 18 UTC.

That comes to at most 3 rebuilds in an item's first three hours, and 4 a day
after that for as long as it stays missing. In the normal case there is just
one: the first rebuild puts the item on the site, and the next run finds it
there.

The limits of this guard:

- It does not stop the rebuilds, it only slows them. If the logs show the
  same item missing day after day, look at the site's build history for a
  failing build, or compare the rules in `src/content-check.js` with the
  site's.
- An item whose feed time is already more than 3 hours old when it first
  becomes the newest waits for the next retry run, up to 6 hours. This
  happens, for example, when a video is given its `Sunday Service` title some
  hours after it was uploaded.
- Nothing is stored between runs. The guard uses only the clock and the
  feed's own times. A cooldown kept in the Workers Cache API was considered
  and not used: that cache is separate in every Cloudflare data center, cron
  runs are placed wherever Cloudflare has room, and the documentation does
  not say the cache works at all for a Worker with no route. A cooldown
  that may not be there on the next run would not be a limit.
- The same limits apply when a build itself could not read a feed and so
  published the page without a sermon card or without the announcements.
  The check sees the item missing and asks for another build, at once if the
  item is still new, otherwise on the next retry run.
- The two rebuilds at fixed times are not held back by the guard.

## One-time setup

1. **Create the deploy hook.** In the Cloudflare dashboard, go to
   Workers & Pages > `christcentraleastbay` > Settings > Builds > Deploy Hooks.
   Name it `monthly-rebuild`, choose the `main` branch, select Create, and copy
   the URL.
2. **Deploy this Worker** from this folder:

   ```bash
   cd workers/monthly-rebuild
   npx wrangler deploy
   ```

3. **Store the hook URL as a secret** (paste it when prompted):

   ```bash
   npx wrangler secret put DEPLOY_HOOK_URL
   ```

Never put the hook URL in code or config. Anyone who has it can trigger
builds. If it leaks, delete the hook in the dashboard, create a new one, and
run `wrangler secret put` again.

## Checking it works

- The Worker's logs in the Cloudflare dashboard (under Workers & Pages >
  `christcentraleastbay-monthly-rebuild`) show what each hourly run found and
  decided:

  ```text
  Content check (37 * * * *)
  Newest sermon 2026-12-13 (video VBrSM62Cz6M), feed time 31 h ago: on the live site
  Newest announcement https://mailchi.mp/..., feed time 40 min ago: NOT on the live site
  Decision: rebuild (announcement https://mailchi.mp/... missing)
  Rebuild triggered (37 * * * *; announcement https://mailchi.mp/... missing): {...}
  ```

  After the first deploy with the hourly check, read a few runs. A line such
  as `Sermon feed: could not be read (Error: HTTP 403)` every hour would mean
  that YouTube, Mailchimp, or a security rule on the site's own zone is
  turning the Worker away. The YouTube feed does fail now and then; a run or
  two like that is normal.
- In the dashboard's Deploy Hooks list, the hook shows when it was last
  triggered, and the site's build history marks those builds as started by
  a deploy hook.
- To test without waiting for the next trigger, run `npx wrangler dev --test-scheduled`
  here. Opening `http://localhost:8787/__scheduled?cron=37+*+*+*+*` runs the
  content check, which reads the real feeds and the real site. Opening
  `http://localhost:8787/__scheduled` with no `cron` runs an unconditional
  rebuild. Be aware that with the real secret available locally (for example
  in `.dev.vars`), either one can trigger a real production build.

Two Cloudflare limits to keep in mind on the Workers Free plan: an account
may have 5 cron triggers in total, and this Worker uses 3 of them; and a
cron run gets 10 ms of CPU time. The check needs a few milliseconds, most of
it for the announcement feed, which is about 1 MB because it carries every
email in full. If the logs show runs ending with a CPU limit error, the check
has outgrown that allowance.

## Tests

`test/rebuild.test.js` covers the decisions above with `fetch` replaced by a
stub, so it touches neither the network nor the deploy hook. It needs no
packages. With the Node version in the root `.nvmrc`:

```bash
cd workers/monthly-rebuild
node --test
```

`npm test` at the root of the repository runs them too, along with the site's
own tests, and so does CI.

The tests are not part of the Worker (wrangler bundles only what
`src/index.js` imports) or of the site's build.

## Changing the schedule

Edit `triggers.crons` in `wrangler.jsonc` (cron times are UTC), then run
`npx wrangler deploy` again from this folder. Merging to `main` does not
redeploy this Worker. A trigger for a fixed time, such as the date of a
later schedule change, rebuilds every time it fires and needs no change to
the code.
