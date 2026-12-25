// Tests for the rebuild Worker. No dependencies: `npm test` at the
// repository's root. fetch is replaced with a stub, so nothing here touches
// the network or the real deploy hook.
//
// This file is not part of the Worker (wrangler bundles only src/index.js) or
// of the site's build.

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, mock, test } from "node:test";

import worker, { failureMessage } from "../src/index.js";

const HOOK = "https://hook.example/deploy";
const EVERY_THREE_HOURS = "37 */3 * * *";
const JAN_31 = "0 9 31 1 *";

let calls;
let logs;
/** Replaces fetch with a deploy hook that answers as given. */
function stubHook({ status = 200, body = '{"success":true}' } = {}) {
  mock.method(globalThis, "fetch", async (url, init) => {
    calls.push({ url: String(url), method: init?.method });
    return new Response(body, { status });
  });
}
const run = (cron, env = { DEPLOY_HOOK_URL: HOOK }) => worker.scheduled({ cron }, env);

beforeEach(() => {
  calls = [];
  logs = [];
  mock.method(console, "log", (line) => logs.push(line));
});
afterEach(() => mock.restoreAll());

describe("a scheduled run", () => {
  for (const cron of [EVERY_THREE_HOURS, JAN_31]) {
    test(`"${cron}" posts to the deploy hook, once, and reads nothing else`, async () => {
      stubHook();
      await run(cron);
      assert.deepEqual(calls, [{ url: HOOK, method: "POST" }]);
      assert.deepEqual(logs, [`Rebuild triggered (${cron}): {"success":true}`]);
    });
  }

  test("a deploy hook error fails the run, so it shows in the Worker's logs as a failure", async () => {
    stubHook({ status: 500, body: "boom" });
    await assert.rejects(run(EVERY_THREE_HOURS), /^Error: Deploy hook returned 500: boom$/);
  });

  test("a missing secret fails the run before anything is asked for", async () => {
    stubHook();
    await assert.rejects(run(EVERY_THREE_HOURS, {}), /^Error: DEPLOY_HOOK_URL secret is not set$/);
    assert.deepEqual(calls, []);
  });
});

// --- Telling Slack that a build failed ---

const SLACK = "https://hooks.slack.example/services/T000/B000/XXXX";
/** A Workers Builds event as the queue carries it, for a build of the site that failed. */
const failed = ({ type = "cf.workersBuilds.worker.build.failed", workerName = "christcentraleastbay", ...trigger } = {}) => ({
  type,
  source: { type: "workersBuilds.worker", workerName },
  payload: {
    buildUuid: "b0b0b0b0-1111-2222-3333-444444444444",
    status: "failed",
    buildTriggerMetadata: { buildTriggerSource: "deploy_hook", branch: "main", commitHash: "abc123def456", ...trigger },
  },
  metadata: { accountId: "acc0unt" },
});
/** A queue batch of these bodies, and which of its messages the Worker acknowledged. */
function batchOf(...bodies) {
  const acked = [];
  return { acked, messages: bodies.map((body, i) => ({ body, ack: () => acked.push(i) })) };
}

describe("what Slack is told", () => {
  test("a failed build the timer started: that it failed, that the site is still up, and where to look", () => {
    assert.equal(
      failureMessage(failed()),
      [
        ":red_circle: *The website’s build failed*, so nothing new was published. The site is still up, showing what it showed before.",
        "• Started by the rebuild timer",
        "• <https://dash.cloudflare.com/acc0unt/workers/services/view/christcentraleastbay/production/builds/b0b0b0b0-1111-2222-3333-444444444444|The build’s log> says why",
        "• <https://github.com/christcentraleastbay/christcentraleastbay.com#when-a-build-fails-for-a-feed|The usual reasons, and what to do about each>",
      ].join("\n"),
    );
  });

  test("a failed build a push started names the commit", () => {
    assert.match(failureMessage(failed({ buildTriggerSource: "push_event" })), /• Started by a push to main \(commit abc123d\)\n/);
  });

  test("nothing for a build that did not fail, a preview build, or another Worker's build", () => {
    assert.equal(failureMessage(failed({ type: "cf.workersBuilds.worker.build.succeeded" })), null);
    assert.equal(failureMessage(failed({ branch: "claude/some-branch" })), null);
    assert.equal(failureMessage(failed({ workerName: "christcentraleastbay-monthly-rebuild" })), null);
    assert.equal(failureMessage("not an event"), null);
    assert.equal(failureMessage(undefined), null);
  });
});

describe("a batch from the queue", () => {
  test("each failed build is posted to Slack once, and every message is acknowledged", async () => {
    stubHook({ body: "ok" });
    const batch = batchOf(failed(), failed({ type: "cf.workersBuilds.worker.build.succeeded" }), failed({ buildTriggerSource: "push_event" }));
    await worker.queue(batch, { SLACK_WEBHOOK_URL: SLACK });
    assert.deepEqual(calls, [
      { url: SLACK, method: "POST" },
      { url: SLACK, method: "POST" },
    ]);
    assert.deepEqual(batch.acked, [0, 1, 2]);
  });

  test("Slack refusing the post fails the run with the message unacknowledged, so the queue sends it again", async () => {
    stubHook({ status: 500, body: "no" });
    const batch = batchOf(failed());
    await assert.rejects(worker.queue(batch, { SLACK_WEBHOOK_URL: SLACK }), /^Error: Slack returned 500: no$/);
    assert.deepEqual(batch.acked, []);
  });

  test("a missing secret fails the run before anything is posted", async () => {
    stubHook();
    const batch = batchOf(failed());
    await assert.rejects(worker.queue(batch, {}), /^Error: SLACK_WEBHOOK_URL secret is not set$/);
    assert.deepEqual(calls, []);
    assert.deepEqual(batch.acked, []);
  });
});
