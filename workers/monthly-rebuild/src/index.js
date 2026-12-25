// Rebuilds the christcentraleastbay site by calling its Workers Builds deploy
// hook, on the timers in wrangler.jsonc. The latest sermon and announcements
// (on the home page and the pages that share them), the coming Sundays in the
// Visit page's structured data and calendar files, and the Sunday schedule in
// effect are all worked out when the site is built, so it is built again
// every few hours whether or not anybody has pushed a change.
//
// It does not look at anything first. It used to: an hourly check read both
// feeds and the live home page and asked for a build only when the newest
// sermon or email was missing from it. That was ten times the code of a
// timer, with rules of its own to keep in step with the site's, for the sake
// of a few builds a day.
//
// A build that fails (a feed that is down, an email without graphics) deploys
// nothing, and the site that is live stays as it is. The next run tries again.
//
// Nobody would know, so this Worker also says so in Slack. Workers Builds
// writes each failed build of the site to a queue (an event subscription, set
// up once: see the README), and the `queue` handler below posts it to a Slack
// channel.
//
// (The Worker is still named "monthly-rebuild" because it began as a monthly
// rebuild.)
//
// DEPLOY_HOOK_URL and SLACK_WEBHOOK_URL are secrets (wrangler secret put ...).
// Never commit either: anyone who has the first can trigger builds, and
// anyone who has the second can post to the channel.

const HOOK_TIMEOUT_MS = 30000;
/** The site's Worker, whose builds these are. */
const SITE = "christcentraleastbay";
const WHAT_TO_DO = "https://github.com/christcentraleastbay/christcentraleastbay.com#when-a-build-fails-for-a-feed";

/**
 * What to tell Slack about a Workers Builds event, or null for one that needs
 * no message. Only a failed build of the live site does: a preview build for
 * a pull request is reported on the pull request, and anything else the queue
 * may one day carry is passed over.
 *
 * @param {any} event The body of a queue message.
 * @returns {string | null} Slack's own markup: *bold*, <address|words>.
 */
export function failureMessage(event) {
  if (event?.type !== "cf.workersBuilds.worker.build.failed" || event.source?.workerName !== SITE) return null;
  const { buildUuid, buildTriggerMetadata: trigger = {} } = event.payload ?? {};
  if (trigger.branch && trigger.branch !== "main") return null;

  const startedBy =
    trigger.buildTriggerSource === "deploy_hook"
      ? "the rebuild timer"
      : trigger.buildTriggerSource === "push_event"
        ? `a push to main${trigger.commitHash ? ` (commit ${trigger.commitHash.slice(0, 7)})` : ""}`
        : "someone, by hand";
  const log = `https://dash.cloudflare.com/${event.metadata?.accountId}/workers/services/view/${SITE}/production/builds/${buildUuid}`;
  return [
    ":red_circle: *The website’s build failed*, so nothing new was published. The site is still up, showing what it showed before.",
    `• Started by ${startedBy}`,
    `• <${log}|The build’s log> says why`,
    `• <${WHAT_TO_DO}|The usual reasons, and what to do about each>`,
  ].join("\n");
}

export default {
  async scheduled(controller, env) {
    if (!env.DEPLOY_HOOK_URL) {
      throw new Error("DEPLOY_HOOK_URL secret is not set");
    }

    const res = await fetch(env.DEPLOY_HOOK_URL, {
      method: "POST",
      signal: AbortSignal.timeout(HOOK_TIMEOUT_MS),
    });
    const body = await res.text();

    if (!res.ok) {
      throw new Error(`Deploy hook returned ${res.status}: ${body}`);
    }

    console.log(`Rebuild triggered (${controller.cron ?? ""}): ${body}`);
  },

  async queue(batch, env) {
    if (!env.SLACK_WEBHOOK_URL) {
      throw new Error("SLACK_WEBHOOK_URL secret is not set");
    }

    for (const message of batch.messages) {
      const text = failureMessage(message.body);
      if (text) {
        const res = await fetch(env.SLACK_WEBHOOK_URL, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text }),
          signal: AbortSignal.timeout(HOOK_TIMEOUT_MS),
        });
        // Thrown, so that the queue delivers the message again: Slack may be back by then.
        if (!res.ok) {
          throw new Error(`Slack returned ${res.status}: ${await res.text()}`);
        }
        console.log(`Told Slack that build ${message.body.payload?.buildUuid} failed`);
      }
      message.ack();
    }
  },
};
