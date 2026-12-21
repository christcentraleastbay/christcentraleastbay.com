# Scheduled rebuild Worker

Some of the site's content is worked out when the site is built: the home page
and the This Week page show the announcement graphics from the newest email in
the Mailchimp archive as a carousel (a build fails, and deploys nothing, when
that email has no graphics), the home page and the Sermons page show the latest sermon
from the church's "Sunday Worship Service" playlist on YouTube, and the Visit
page's structured data (read by search engines, not shown on the page) lists
the next 12 Sundays as events. If nobody pushes to `main` for a while, these
go stale. This small Worker runs on Cron Triggers and calls the site's Workers
Builds deploy hook, which rebuilds and deploys `main`.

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

1. It reads the YouTube feed of the church's "Sunday Worship Service"
   playlist and the Mailchimp archive feed, the same two feeds the site reads
   when it is built, and picks the newest sermon recording and the newest
   announcement by the site's own rules. For a sermon that means a title like
   `2026-12-06 Sunday Service` or
   `2026-12-20 Sunday Service | Advent - Sent to bring us home`, with the
   newest date in a title winning. The playlist feed holds only the first 15
   or so videos of the playlist, in the playlist's order, so
   `sermonRecordings()` still leaves out a video titled any other way and
   sorts the rest by service date; a recording that is not in the playlist,
   or is further down it than that, is not seen. For an announcement it means
   the most recently sent email with a `mailchi.mp` link.
2. It then reads the live home page, `https://www.christcentraleastbay.com/`,
   and looks for the sermon's YouTube video ID and the announcement's link in
   it. The request asks for an uncached copy and adds a query string that is
   new on every run (the site ignores it), so it sees the page as it is now.
3. If either one is missing, it calls the deploy hook.

The rules for picking the newest item are not written in this folder. They
are in `src/data/feed-rules.ts` at the root of the repository, with the
feeds' addresses, and the site's build (`src/data/sermons.ts` and
`src/data/announcements.ts`) and this Worker both import that one file, so
they cannot disagree. Wrangler bundles it into the Worker with the two small
files it uses (`src/data/xml.ts` and `src/data/excluded-name.mjs`). **A
change to those files reaches the Worker only when it is redeployed**, so
after changing the rules, run `npx wrangler deploy` here as well. Until then
the Worker goes on checking by the old rules.

## When a read fails

A read that fails is tried again within the same run, so a feed that is down
for a moment does not make a new sermon or announcement wait for the next
hour. Each of the three reads (the two feeds and the live page) is tried up
to four times: at once, then after pauses of 10 seconds, 30 seconds and 2
minutes. Each try has a 10-second limit. Only the read that failed is
repeated.

A read counts as failed when the request fails or times out, when the answer
is an error status, or when the answer is not what was asked for:

- a feed without its closing tag (`</feed>` or `</rss>`), which is what an
  error page sent as a success or a download cut off part way looks like. It
  is never searched for items.
- a whole feed with no sermon recording, or no announcement, in it.
- a page that is cut off, or is not the site's home page.

If a feed still cannot be read after the fourth try, it is left out of the
check, and the other feed is still checked on its own. If neither feed gave
an item, or the live page still cannot be read, the run does nothing. The
next hour's run starts again from the beginning.

Trying a read again never causes a rebuild by itself, and never more than
one. The decision is made once per run, after the reads, by the same rules
whether or not anything was retried: an item counts as missing only if its
own feed was read, the live page was read, and the page does not have it. A
feed that has not changed is read once and nothing else happens. The loop
guard below applies as before. The live page is read after the feeds, so
however long the feeds took, the page it is compared with is current.

In the worst case, with every try timing out, a run lasts about 7 minutes
(3 minutes 20 seconds for the feeds and the same for the page). Cloudflare
allows a cron run 15 minutes, and time spent waiting does not count against
the CPU limit. A run makes at most 13 requests of the 50 it is allowed. The
pauses are `retry.delaysMs` in `src/content-check.js`.

The check only looks at the newest item of each kind, and only for its video
ID or link. It does not notice an announcement whose title was edited, a
sermon's title added to a video that is already on the site
(`… Sunday Service | <title>`), an item that was deleted, or a change further
down the list. The weekly rebuild picks those up.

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
  failing build, or check that this Worker was redeployed after the last
  change to `src/data/feed-rules.ts`.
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
- The same limits apply when the build itself fails: it could not read a
  feed, or the newest email has no announcement graphics, or one of them
  could not be downloaded or prepared. A failed build deploys nothing, so the
  check goes on seeing the item missing and asks for another build, at once
  if the item is still new, otherwise on the next retry run. An email with no
  graphics is never put on the site by another build: those builds, 4 a day,
  fail until a newer email with graphics is sent.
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

  A read that failed and was tried again shows as lines like these, before
  the lines above:

  ```text
  Sermon feed: could not be read (Error: HTTP 503); trying again in 10 s
  Sermon feed: could not be read (Error: HTTP 503); trying again in 30 s
  ```

  and one that was given up for the run ends with
  `Sermon feed: could not be read (Error: HTTP 503), after 4 tries`.

  After the first deploy with the hourly check, read a few runs. A line such
  as `Sermon feed: could not be read (Error: HTTP 403), after 4 tries` every
  hour would mean that YouTube, Mailchimp, or a security rule on the site's
  own zone is turning the Worker away. The YouTube feed does fail now and
  then; a run or two like that is normal.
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
email in full. Waiting for a request or for a pause between tries uses none.
If the logs show runs ending with a CPU limit error, the check has outgrown
that allowance.

## Tests

`test/rebuild.test.js` covers the decisions above with `fetch` replaced by a
stub, so it touches neither the network nor the deploy hook, and with the
pauses between tries replaced, so it does not wait. It needs no packages. With the Node version in the root `.nvmrc`:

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
