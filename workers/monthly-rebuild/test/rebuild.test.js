// Tests for the rebuild Worker. No dependencies: `npm test` at the
// repository's root. fetch is replaced with a stub, so nothing here touches
// the network or the real deploy hook.
//
// This file is not part of the Worker (wrangler bundles only src/index.js) or
// of the site's build.

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, mock, test } from "node:test";

import worker from "../src/index.js";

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
