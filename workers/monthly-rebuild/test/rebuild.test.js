// Tests for the rebuild Worker. No dependencies: `npm test` at the
// repository's root. fetch is replaced with a stub, so nothing here touches
// the network, the real deploy hook, Slack or Cloudflare's API.
//
// This file is not part of the Worker (wrangler bundles only src/index.js) or
// of the site's build.

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, mock, test } from "node:test";

import worker, { buildLog, failedBefore, failureMessage, failureReason, recoveryMessage, siteBuilds } from "../src/index.js";

const HOOK = "https://hook.example/deploy";
const TOKEN = "t0ken";
const scheduledEnv = { DEPLOY_HOOK_URL: HOOK, CLOUDFLARE_ACCOUNT_ID: "acc0unt", CLOUDFLARE_API_TOKEN: TOKEN };
// The triggers in wrangler.jsonc. Cloudflare hands a run the one that started it.
const SUNDAY_AFTERNOON = "0 0 * * MON";
const WEDNESDAY_AFTERNOON = "0 22 * * WED";
const JAN_31 = "0 9 31 1 *";
const EVERY_THREE_HOURS = "37 */3 * * *";

let calls;
let logs;
let warnings;
/** Replaces fetch with a deploy hook that answers as given. */
function stubHook({ status = 200, body = '{"success":true}' } = {}) {
  mock.method(globalThis, "fetch", async (url, init) => {
    calls.push({ url: String(url), method: init?.method });
    return new Response(body, { status });
  });
}
const run = (cron, env = scheduledEnv) => worker.scheduled({ cron }, env);

beforeEach(() => {
  calls = [];
  logs = [];
  warnings = [];
  mock.method(console, "log", (line) => logs.push(line));
  mock.method(console, "warn", (line) => warnings.push(line));
});
afterEach(() => mock.restoreAll());

describe("a scheduled run", () => {
  for (const cron of [SUNDAY_AFTERNOON, WEDNESDAY_AFTERNOON, JAN_31]) {
    test(`"${cron}" posts to the deploy hook, once, and reads nothing else`, async () => {
      stubHook();
      await run(cron);
      assert.deepEqual(calls, [{ url: HOOK, method: "POST" }]);
      assert.deepEqual(logs, [`Rebuild triggered (${cron}): {"success":true}`]);
    });
  }

  test("the regular triggers still work with only the deploy hook configured", async () => {
    stubHook();
    for (const cron of [SUNDAY_AFTERNOON, WEDNESDAY_AFTERNOON, JAN_31]) {
      await run(cron, { DEPLOY_HOOK_URL: HOOK });
    }
    assert.deepEqual(urls(), [HOOK, HOOK, HOOK]);
  });

  test("a deploy hook error fails the run, so it shows in the Worker's logs as a failure", async () => {
    stubHook({ status: 500, body: "boom" });
    await assert.rejects(run(SUNDAY_AFTERNOON), /^Error: Deploy hook returned 500: boom$/);
  });

  test("a missing secret fails the run before anything is asked for", async () => {
    stubHook();
    await assert.rejects(run(SUNDAY_AFTERNOON, {}), /^Error: DEPLOY_HOOK_URL secret is not set$/);
    assert.deepEqual(calls, []);
  });
});

// --- Telling Slack that a build failed ---

const SLACK = "https://hooks.slack.example/services/T000/B000/XXXX";
/** The build the events below are about. */
const THIS = "b0b0b0b0-1111-2222-3333-444444444444";
/** A Workers Builds event as the queue carries it, for a build of the site that failed. */
const failed = ({ type = "cf.workersBuilds.worker.build.failed", workerName = "christcentraleastbay", ...trigger } = {}) => ({
  type,
  source: { type: "workersBuilds.worker", workerName },
  payload: {
    buildUuid: THIS,
    status: "failed",
    buildTriggerMetadata: { buildTriggerSource: "deploy_hook", branch: "main", commitHash: "abc123def456", ...trigger },
  },
  metadata: { accountId: "acc0unt" },
});
/** The same, for a build of the site that succeeded. */
const succeeded = (trigger = {}) => {
  const event = failed({ type: "cf.workersBuilds.worker.build.succeeded", ...trigger });
  return { ...event, payload: { ...event.payload, status: "success", buildOutcome: "success" } };
};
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

  test("with what the build's log says: the same, and the error as it was written, under the link to the log", () => {
    assert.equal(
      failureMessage(failed(), { found: "first error", text: "Error: [sermons] The YouTube playlist feed could not be read (Error: HTTP 503)." }),
      [
        ":red_circle: *The website’s build failed*, so nothing new was published. The site is still up, showing what it showed before.",
        "• Started by the rebuild timer",
        "• <https://dash.cloudflare.com/acc0unt/workers/services/view/christcentraleastbay/production/builds/b0b0b0b0-1111-2222-3333-444444444444|The build’s log> says why. Its first error:",
        "```Error: [sermons] The YouTube playlist feed could not be read (Error: HTTP 503).```",
        "• <https://github.com/christcentraleastbay/christcentraleastbay.com#when-a-build-fails-for-a-feed|The usual reasons, and what to do about each>",
      ].join("\n"),
    );
    assert.match(failureMessage(failed(), { found: "last line", text: "Build was timed out" }), /says why\. Its last line:\n```Build was timed out```\n/);
  });

  test("nothing in the log can notify the channel, make a link, or end the quote early", () => {
    const text = failureMessage(failed(), { found: "first error", text: "Error: <!channel> <https://evil.example|click> a && b ```*bold*``` `code`" });
    assert.match(text, /\n```Error: &lt;!channel&gt; &lt;https:\/\/evil\.example\|click&gt; a &amp;&amp; b '''\*bold\*''' 'code'```\n/);
    // The two that open and close the quote, and no other.
    assert.equal(text.split("```").length, 3);
  });

  test("nothing for a build that did not fail, a preview build, or another Worker's build", () => {
    assert.equal(failureMessage(failed({ branch: "claude/some-branch" }), { found: "first error", text: "Error: boom" }), null);
    assert.equal(failureMessage(failed({ type: "cf.workersBuilds.worker.build.succeeded" })), null);
    assert.equal(failureMessage(failed({ branch: "claude/some-branch" })), null);
    assert.equal(failureMessage(failed({ workerName: "christcentraleastbay-monthly-rebuild" })), null);
    assert.equal(failureMessage("not an event"), null);
    assert.equal(failureMessage(undefined), null);
  });
});

// --- Reading why from the build's log ---

const LOGS = "https://api.cloudflare.com/client/v4/accounts/acc0unt/builds/builds/b0b0b0b0-1111-2222-3333-444444444444/logs";
/** The cursor Cloudflare gives with the end of a log, and goes on giving. */
const END = "WzAsNDM0XQ";

/** One answer from the Builds API: a page of a log, as [when, what was printed] entries. */
function page(lines, { cursor = END, truncated = false } = {}) {
  const result = { cursor, truncated, lines: lines.map((line, i) => [1798084824475 + i, line]), events: [] };
  return () => Response.json({ success: true, errors: [], messages: [], result });
}
/** A refusal from the Builds API. */
const refusal = (status, message) => () => Response.json({ success: false, errors: [{ code: 12006, message }], messages: [], result: null }, { status });
/** What fetch rejects with when its time limit passes. */
const timedOut = () => {
  throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
};

let posts;
/**
 * Replaces fetch with Cloudflare's API, which gives these answers in turn
 * (the last one again after that), a working deploy hook and Slack.
 * Each answer is a function, so that it can throw.
 */
function stubCloudflare(answers, { slack = { status: 200, body: "ok" } } = {}) {
  let asked = 0;
  calls = [];
  posts = [];
  mock.method(globalThis, "fetch", async (url, init = {}) => {
    const call = { url: String(url), method: init.method ?? "GET", authorization: new Headers(init.headers).get("authorization"), signal: init.signal };
    calls.push(call);
    if (call.url.startsWith("https://api.cloudflare.com/")) return answers[Math.min(asked++, answers.length - 1)]();
    if (call.url === HOOK) return Response.json({ success: true });
    posts.push(JSON.parse(init.body).text);
    return new Response(slack.body, { status: slack.status });
  });
}
const urls = () => calls.map((call) => call.url);

/**
 * The log of a build that failed because YouTube's feed was down, as
 * Workers Builds kept it: the shape of a real one, shortened.
 */
const feedDown = () => [
  "Initializing build environment...",
  "Success: Finished initializing build environment",
  "Cloning repository...",
  "Installing project dependencies: npm clean-install --progress=false",
  "",
  "added 216 packages, and audited 217 packages in 6s",
  "",
  "5 vulnerabilities (3 moderate, 2 high)",
  "Executing user build command: npm run build",
  "",
  "> christcentraleastbay-com@0.0.1 build",
  "> astro build",
  "",
  '04:00:50 [build] output: "static"',
  "04:00:51 [vite] ✓ built in 465ms",
  " generating static routes ",
  "04:00:57   ├─ /404.html (+26ms) ",
  "[sermons] Read of https://www.youtube.com/feeds/videos.xml?playlist_id=PL_1 failed (Error: HTTP 503); trying again in 2 s.",
  "[sermons] Read of https://www.youtube.com/feeds/videos.xml?playlist_id=PL_1 failed (Error: HTTP 503); trying again in 5 s.",
  "04:01:04 [ERROR] Error: [sermons] The YouTube playlist feed could not be read (Error: HTTP 503). The build stops here, so that a site with no sermons is not deployed over one that has them. Build again once https://www.youtube.com/feeds/videos.xml?playlist_id=PL_1 answers.",
  "    at readSermons (file:///opt/buildhome/repo/dist/.prerender/chunks/sermons_BeaAOG1C.mjs:47:9)",
  "    at process.processTicksAndRejections (node:internal/process/task_queues:104:5)",
  "04:01:04 [ERROR] [build] Caught error rendering /sermons: Error: [sermons] The YouTube playlist feed could not be read (Error: HTTP 503). The build stops here, so that a site with no sermons is not deployed over one that has them. Build again once https://www.youtube.com/feeds/videos.xml?playlist_id=PL_1 answers.",
  "[sermons] The YouTube playlist feed could not be read (Error: HTTP 503). The build stops here, so that a site with no sermons is not deployed over one that has them. Build again once https://www.youtube.com/feeds/videos.xml?playlist_id=PL_1 answers.",
  "  Stack trace:",
  "    at readSermons (file:///opt/buildhome/repo/dist/.prerender/chunks/sermons_BeaAOG1C.mjs:47:9)",
  "  Caused by:",
  "  HTTP 503",
  "    at read (file:///opt/buildhome/repo/dist/.prerender/chunks/feed_Cp46GW2O.mjs:112:22)",
  "04:00:57   ├─ /sermons/index.html",
  "Failed: error occurred while running build command",
];
const FEED_DOWN =
  "Error: [sermons] The YouTube playlist feed could not be read (Error: HTTP 503). The build stops here, so that a site with no sermons is not deployed over one that has them. Build again once https://www.youtube.com/feeds/videos.xml?playlist_id=PL_1 answers.";

describe("a build's log, read from Cloudflare", () => {
  const read = () => buildLog("acc0unt", "b0b0b0b0-1111-2222-3333-444444444444", TOKEN);

  test("is asked for with the token, and again with the cursor, until the cursor stops moving", async () => {
    stubCloudflare([page(["one", "two"]), page([])]);
    assert.deepEqual(await read(), { lines: ["one", "two"], complete: true });
    assert.deepEqual(urls(), [LOGS, `${LOGS}?cursor=${END}`]);
    for (const call of calls) {
      assert.equal(call.method, "GET");
      assert.equal(call.authorization, `Bearer ${TOKEN}`);
      assert.ok(call.signal instanceof AbortSignal, "Every request for the log has a time limit.");
    }
    assert.equal(new Set(calls.map((call) => call.signal)).size, 1, "The time limit is for the whole log, not for each page.");
  });

  test("a log in several pages is read to its end, in order", async () => {
    stubCloudflare([
      page(["one", "two"], { cursor: "a", truncated: true }),
      page(["three"], { cursor: "b", truncated: true }),
      page(["four"], { cursor: "c" }),
      page([], { cursor: "c" }),
    ]);
    assert.deepEqual(await read(), { lines: ["one", "two", "three", "four"], complete: true });
    assert.deepEqual(urls(), [LOGS, `${LOGS}?cursor=a`, `${LOGS}?cursor=b`, `${LOGS}?cursor=c`]);
  });

  test("an answer with no cursor is the last page", async () => {
    stubCloudflare([() => Response.json({ success: true, errors: [], messages: [], result: { truncated: false, lines: [[1, "one"]] } })]);
    assert.deepEqual(await read(), { lines: ["one"], complete: true });
    assert.equal(calls.length, 1);
  });

  test("a page that is empty but cut short is not the end", async () => {
    stubCloudflare([page([], { cursor: "a", truncated: true }), page(["one"], { cursor: "b" }), page([], { cursor: "b" })]);
    assert.deepEqual(await read(), { lines: ["one"], complete: true });
  });

  test("a log Cloudflare cut short for good is read as far as it goes, and marked as not complete", async () => {
    stubCloudflare([page(["one", "two"], { truncated: true }), page([], { truncated: true })]);
    assert.deepEqual(await read(), { lines: ["one", "two"], complete: false });
    assert.equal(calls.length, 2);
  });

  test("a log that goes on and on is given up at ten pages, and marked as not complete", async () => {
    let n = 0;
    stubCloudflare([() => page([`line ${++n}`], { cursor: `c${n}`, truncated: true })()]);
    const log = await read();
    assert.equal(calls.length, 10);
    assert.deepEqual(log, { lines: Array.from({ length: 10 }, (_, i) => `line ${i + 1}`), complete: false });
  });

  test("entries that are not [when, what was printed] are passed over", async () => {
    stubCloudflare([() => Response.json({ success: true, result: { cursor: END, lines: [[1, "one"], null, "two", [2], [3, 4], [5, "three"]] } }), page([])]);
    assert.deepEqual((await read()).lines, ["one", "three"]);
  });

  test("the account and the build are written into the address as text, never as more of the address", async () => {
    stubCloudflare([page([])]);
    await buildLog("acc/../0unt", "b?cursor=x#", TOKEN);
    assert.deepEqual(urls(), ["https://api.cloudflare.com/client/v4/accounts/acc%2F..%2F0unt/builds/builds/b%3Fcursor%3Dx%23/logs"]);
  });

  test("a refusal rejects, with what Cloudflare said", async () => {
    stubCloudflare([refusal(401, "Invalid token")]);
    await assert.rejects(read(), /^Error: Cloudflare returned 401: Invalid token$/);
  });

  test("a refusal on a later page rejects too: half a log is not passed off as a log", async () => {
    stubCloudflare([page(["one"], { cursor: "a", truncated: true }), () => new Response("upstream timed out", { status: 504 })]);
    await assert.rejects(read(), /^Error: Cloudflare returned 504$/);
  });

  test("an answer that is not a build log rejects", async () => {
    for (const answer of [
      () => new Response("<html>hello</html>"),
      () => Response.json({ success: true, result: null }),
      () => Response.json({ success: true, result: { cursor: END, lines: "one" } }),
      () => Response.json(null),
    ]) {
      stubCloudflare([answer]);
      await assert.rejects(read(), /^Error: Cloudflare returned 200, and not a build log$/);
    }
    stubCloudflare([() => Response.json({ success: false, errors: [{ message: "Not found" }, { message: "Really" }], result: { lines: [] } })]);
    await assert.rejects(read(), /^Error: Cloudflare returned 200: Not found; Really$/);
  });

  test("running out of time rejects, whether Cloudflare never answers or stops part of the way through an answer", async () => {
    stubCloudflare([timedOut]);
    await assert.rejects(read(), { name: "TimeoutError" });

    const stalled = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{"success":true,"result":{"lines":[[1,"on'));
        controller.error(new DOMException("The operation was aborted due to timeout", "TimeoutError"));
      },
    });
    stubCloudflare([() => new Response(stalled)]);
    await assert.rejects(read(), { name: "TimeoutError" });
  });
});

describe("why a build failed, from its log", () => {
  const whole = (...lines) => ({ lines, complete: true });

  test("the first error, without its clock, its label, its stack trace, or the same error told again", () => {
    assert.deepEqual(failureReason(whole(...feedDown())), { found: "first error", text: FEED_DOWN });
  });

  test("an error over several lines keeps them, up to six, and stops at a blank line or at Workers Builds' own last word", () => {
    const vite = [
      "[vite] ✗ Build failed in 300ms",
      '[vite]: Rollup failed to resolve import "missing" from "/opt/buildhome/repo/src/pages/index.astro".',
      "This is most likely unintended because it can break your application at runtime.",
      "If you do want to externalize this module explicitly add it to",
      "`build.rollupOptions.external`",
    ];
    assert.deepEqual(failureReason(whole(`12:00:00 [ERROR] ${vite[0]}`, ...vite.slice(1), "Failed: error occurred while running build command")), {
      found: "first error",
      text: vite.join("\n"),
    });
    assert.deepEqual(failureReason(whole("[ERROR] one", "two", "three", "four", "five", "six", "seven", "eight")), {
      found: "first error",
      text: "one\ntwo\nthree\nfour\nfive\nsix",
    });
    assert.deepEqual(
      failureReason(
        whole(
          "✘ [ERROR] Missing entry-point: the entry-point should be specified.",
          "",
          "  If you think this is a bug, please open an issue",
          "Failed: error occurred while running deploy command",
        ),
      ),
      { found: "first error", text: "Missing entry-point: the entry-point should be specified." },
    );
  });

  test("npm's errors, past its codes to the sentence, and not as far as where it kept its own log", () => {
    // A real one: a branch with no package.json.
    assert.deepEqual(
      failureReason(
        whole(
          "Cloning repository...",
          "Executing user build command: npm run build",
          "npm error code ENOENT",
          "npm error syscall open",
          "npm error path /opt/buildhome/repo/package.json",
          "npm error errno -2",
          "npm error enoent Could not read package.json: Error: ENOENT: no such file or directory, open '/opt/buildhome/repo/package.json'",
          "npm error enoent This is related to npm not being able to find a file.",
          "npm error enoent",
          "npm error A complete log of this run can be found in: /opt/buildhome/.npm/_logs/2026-11-29T21_56_36_645Z-debug-0.log",
          "Failed: error occurred while running build command",
        ),
      ),
      {
        found: "first error",
        text: [
          "npm error code ENOENT",
          "npm error syscall open",
          "npm error path /opt/buildhome/repo/package.json",
          "npm error errno -2",
          "npm error enoent Could not read package.json: Error: ENOENT: no such file or directory, open '/opt/buildhome/repo/package.json'",
          "npm error enoent This is related to npm not being able to find a file.",
        ].join("\n"),
      },
    );
    assert.deepEqual(
      failureReason(whole("npm error code E503", "npm error 503 Service Unavailable - GET https://registry.npmjs.org/astro", "npm error A complete log of this run can be found in: /opt/buildhome/.npm/_logs/debug-0.log")),
      { found: "first error", text: "npm error code E503\nnpm error 503 Service Unavailable - GET https://registry.npmjs.org/astro" },
    );
    assert.deepEqual(
      failureReason(
        whole(
          "Installing project dependencies: npm clean-install --progress=false",
          "npm warn deprecated something@1.0.0: no longer supported",
          "npm error code ERESOLVE",
          "npm error ERESOLVE could not resolve",
          "npm error",
          "npm error While resolving: astro@7.4.13",
          "npm error A complete log of this run can be found in: /opt/buildhome/.npm/_logs/debug-0.log",
          "Failed: error occurred while installing tools or dependencies",
        ),
      ),
      { found: "first error", text: "npm error code ERESOLVE\nnpm error ERESOLVE could not resolve" },
    );
  });

  test("an error Node itself printed, and a tool's", () => {
    assert.deepEqual(
      failureReason(
        whole(
          "file:///opt/buildhome/repo/astro.config.mjs:3",
          "    nope();",
          "    ^",
          "",
          "ReferenceError: nope is not defined",
          "    at file:///opt/buildhome/repo/astro.config.mjs:3:1",
          "",
          "Node.js v24.22.3",
        ),
      ),
      { found: "first error", text: "ReferenceError: nope is not defined" },
    );
    assert.deepEqual(
      failureReason(whole("Cloning repository...", "fatal: Remote branch main not found in upstream origin", "Failed: error occurred while cloning repository")),
      { found: "first error", text: "fatal: Remote branch main not found in upstream origin" },
    );
  });

  test("a line that only mentions an error is not one", () => {
    const lines = [
      "[sermons] Read of https://youtube.example/feed failed (Error: HTTP 503); trying again in 2 s.",
      "0 errors, 2 warnings",
      "Checking for errors: none",
      "Build was timed out",
    ];
    assert.deepEqual(failureReason(whole(...lines)), { found: "last line", text: "Build was timed out" });
  });

  test("colour codes and other control characters are taken out", () => {
    assert.deepEqual(
      failureReason(whole("\x1b[2m04:01:04\x1b[22m \x1b[31m[ERROR]\x1b[39m\tboom\r", "\x1b[2m    at somewhere (file.mjs:1:1)\x1b[22m")),
      { found: "first error", text: "boom" },
    );
  });

  test("no error in the log: its last line that says anything, which is Workers Builds' own verdict", () => {
    assert.deepEqual(failureReason(whole("Initializing build environment...", "Build was timed out", "", "  ")), {
      found: "last line",
      text: "Build was timed out",
    });
    // A real one, which Workers Builds kept as one line with a line break in it.
    assert.deepEqual(
      failureReason(
        whole(
          "Initializing build environment...",
          "Success: Finished initializing build environment",
          "Build failed: Your build is configured with a build token that belongs to a user who has left your organization.\nTo fix: Go to your Worker > Settings > Builds > API token, select or create a new build token, and retry the build.",
        ),
      ),
      {
        found: "last line",
        text: "Build failed: Your build is configured with a build token that belongs to a user who has left your organization. To fix: Go to your Worker > Settings > Builds > API token, select or create a new build token, and retry the build.",
      },
    );
  });

  test("a label with nothing after it, and nothing under it, is no reason: the last line is", () => {
    assert.deepEqual(failureReason(whole("04:01:04 [ERROR]", "", "Failed: error occurred while running build command")), {
      found: "last line",
      text: "Failed: error occurred while running build command",
    });
  });

  test("a log whose end was not read: an error in it still counts, but its last line is not the log's", () => {
    assert.deepEqual(failureReason({ lines: ["Cloning repository...", "04:01:04 [ERROR] boom"], complete: false }), {
      found: "first error",
      text: "boom",
    });
    assert.equal(failureReason({ lines: ["Cloning repository...", "Installing nodejs 24.22.3"], complete: false }), null);
  });

  test("nothing for a log with nothing in it", () => {
    assert.equal(failureReason(whole()), null);
    assert.equal(failureReason(whole("", "   ")), null);
  });

  test("never more than 700 characters, and the cut is marked", () => {
    const long = failureReason(whole(`[ERROR] ${"graphic.png (HTTP 404); ".repeat(100)}`));
    assert.equal(long.text.length, 700);
    assert.match(long.text, /^graphic\.png \(HTTP 404\); .*…$/);

    const lines = failureReason(whole(`[ERROR] ${"a".repeat(300)}`, "b".repeat(300), "c".repeat(300), "d".repeat(300)));
    assert.equal(lines.text.split("\n").length, 3);
    assert.equal(lines.text.length, 700);
    assert.match(lines.text, /^a{300}\nb{300}\nc{97}…$/);

    assert.equal(failureReason(whole("x".repeat(5000))).text.length, 700);

    // An emoji is two code units, and the cut does not fall between them.
    const emoji = failureReason(whole(`[ERROR] ${"a".repeat(698)}😀 and more`));
    assert.equal(emoji.text, `${"a".repeat(698)}…`);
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

  // --- With a token to read the build's log ---

  const env = { SLACK_WEBHOOK_URL: SLACK, CLOUDFLARE_API_TOKEN: TOKEN };
  const COULD_NOT = "Could not read the log of build b0b0b0b0-1111-2222-3333-444444444444, so Slack is told without it: ";

  test("with the API token, the log is read first and Slack is told what its first error is", async () => {
    stubCloudflare([page(feedDown()), page([])]);
    const batch = batchOf(failed());
    await worker.queue(batch, env);
    assert.deepEqual(urls(), [LOGS, `${LOGS}?cursor=${END}`, SLACK]);
    assert.deepEqual(posts, [failureMessage(failed(), { found: "first error", text: FEED_DOWN })]);
    assert.match(posts[0], /says why\. Its first error:\n```Error: \[sermons\] The YouTube playlist feed could not be read/);
    assert.deepEqual(batch.acked, [0]);
    assert.deepEqual(warnings, []);
  });

  test("the token goes to Cloudflare and nowhere else", async () => {
    stubCloudflare([page(feedDown()), page([])]);
    await worker.queue(batchOf(failed()), env);
    assert.deepEqual(
      calls.map((call) => [new URL(call.url).host, call.authorization]),
      [
        ["api.cloudflare.com", `Bearer ${TOKEN}`],
        ["api.cloudflare.com", `Bearer ${TOKEN}`],
        ["hooks.slack.example", null],
      ],
    );
    assert.ok(!posts[0].includes(TOKEN));
    assert.ok(!logs.join("\n").includes(TOKEN));
  });

  test("without the token no log is asked for, and Slack is told as before", async () => {
    stubCloudflare([page(feedDown())]);
    const batch = batchOf(failed());
    await worker.queue(batch, { SLACK_WEBHOOK_URL: SLACK });
    assert.deepEqual(urls(), [SLACK]);
    assert.deepEqual(posts, [failureMessage(failed())]);
    assert.deepEqual(batch.acked, [0]);
    assert.deepEqual(warnings, []);
  });

  test("only a build that Slack is told about has its log read", async () => {
    stubCloudflare([page(feedDown()), page([])]);
    const batch = batchOf(failed({ type: "cf.workersBuilds.worker.build.started" }), failed({ branch: "claude/some-branch" }), "not an event");
    await worker.queue(batch, env);
    assert.deepEqual(calls, []);
    assert.deepEqual(batch.acked, [0, 1, 2]);
  });

  for (const [what, answers, why] of [
    ["Cloudflare refuses the token", [refusal(401, "Invalid token")], "Error: Cloudflare returned 401: Invalid token"],
    ["Cloudflare is down", [() => new Response("bad gateway", { status: 502 })], "Error: Cloudflare returned 502"],
    ["Cloudflare does not answer in time", [timedOut], "TimeoutError: The operation was aborted due to timeout"],
    [
      "Cloudflare stops answering after the first page",
      [page(feedDown(), { cursor: "a", truncated: true }), timedOut],
      "TimeoutError: The operation was aborted due to timeout",
    ],
    ["the network fails", [() => Promise.reject(new TypeError("fetch failed"))], "TypeError: fetch failed"],
    ["Cloudflare answers with something else", [() => new Response("<html>")], "Error: Cloudflare returned 200, and not a build log"],
  ]) {
    test(`${what}: Slack is told all the same, without the log, and the Worker's own log says why`, async () => {
      stubCloudflare(answers);
      const batch = batchOf(failed());
      await worker.queue(batch, env);
      assert.deepEqual(posts, [failureMessage(failed())]);
      assert.deepEqual(batch.acked, [0]);
      assert.deepEqual(warnings, [COULD_NOT + why]);
    });
  }

  test("a log that was read and says nothing: Slack is told without it", async () => {
    stubCloudflare([page([])]);
    await worker.queue(batchOf(failed()), env);
    assert.deepEqual(posts, [failureMessage(failed())]);
    assert.deepEqual(warnings, []);
  });

  test("lines in the log that are not text do not stop the post", async () => {
    stubCloudflare([() => Response.json({ success: true, result: { cursor: END, lines: [[1, { not: "text" }], [2, null], 3] } }), page([])]);
    await worker.queue(batchOf(failed()), env);
    assert.deepEqual(posts, [failureMessage(failed())]);
  });

  test("an event that does not say whose build it was: no log is asked for", async () => {
    stubCloudflare([page(feedDown())]);
    const event = failed();
    delete event.metadata;
    await worker.queue(batchOf(event), env);
    assert.deepEqual(urls(), [SLACK]);
  });

  test("each failed build in a batch has its own log read, and one that cannot be read does not cost the other its error", async () => {
    stubCloudflare([page(feedDown()), page([]), refusal(404, "Not found")]);
    const batch = batchOf(failed(), failed({ buildTriggerSource: "push_event" }));
    await worker.queue(batch, env);
    assert.deepEqual(urls(), [LOGS, `${LOGS}?cursor=${END}`, SLACK, LOGS, SLACK]);
    assert.match(posts[0], /Its first error:/);
    assert.equal(posts[1], failureMessage(failed({ buildTriggerSource: "push_event" })));
    assert.deepEqual(batch.acked, [0, 1]);
  });

  test("Slack refusing the post still fails the run, log or no log", async () => {
    stubCloudflare([page(feedDown()), page([])], { slack: { status: 500, body: "no" } });
    const batch = batchOf(failed());
    await assert.rejects(worker.queue(batch, env), /^Error: Slack returned 500: no$/);
    assert.deepEqual(batch.acked, []);
  });
});

// --- Telling Slack that a build succeeded after builds that failed ---

const BUILDS = "https://api.cloudflare.com/client/v4/accounts/acc0unt/builds/workers/ceb469403a1143388fbba0ac6c264879/builds?per_page=100";
const LOG_PAGE = `https://dash.cloudflare.com/acc0unt/workers/services/view/christcentraleastbay/production/builds/${THIS}`;
const HOUR = 3600000;
const NOON = Date.parse("2026-12-25T12:00:00.000Z");

/**
 * The site's builds as the Builds API lists them, newest first, from a few
 * words each: how the build ended ("success", "fail", "cancelled", "skipped",
 * "terminated", or null for one that has not ended), and what was unusual
 * about it. Each started three hours before the one above it, the first at
 * noon, and took a minute, unless `finished` says how many minutes after noon
 * it ended.
 */
function history(...rows) {
  return rows.map(([outcome, { branch = "main", uuid, finished } = {}], i) => {
    const created = NOON - i * 3 * HOUR;
    const stopped = finished === undefined ? created + 60000 : NOON + finished * 60000;
    return {
      build_uuid: uuid ?? `0000000${i}-aaaa-bbbb-cccc-dddddddddddd`,
      status: outcome ? "stopped" : "running",
      build_outcome: outcome,
      created_on: new Date(created).toISOString(),
      stopped_on: outcome ? new Date(stopped).toISOString() : null,
      build_trigger_metadata: { build_trigger_source: branch === "main" ? "deploy_hook" : "push_event", branch, commit_hash: "" },
      pull_request: null,
      deploy_hook: branch === "main" ? { deploy_hook_name: "monthly-rebuild" } : null,
    };
  });
}
/** The build the event is about, as the list has it. */
const this_ = (outcome = "success", more = {}) => [outcome, { uuid: THIS, ...more }];
const preview = (outcome) => [outcome, { branch: "claude/some-branch" }];
/** One answer from the Builds API: these builds, of `total` that the site has had. */
function listed(builds, { total = builds.length } = {}) {
  const result_info = { next_page: total > builds.length, page: 1, per_page: 100, count: builds.length, total_count: total, total_pages: Math.ceil(total / 100) };
  return () => Response.json({ success: true, errors: [], messages: [], result: builds, result_info });
}

describe("the check every three hours", () => {
  for (const outcome of ["fail", "terminated"]) {
    test(`retry a main build with outcome "${outcome}" once, ignoring a newer successful preview`, async () => {
      stubCloudflare([listed(history(preview("success"), [outcome], ["success"]))]);
      await run(EVERY_THREE_HOURS);
      assert.deepEqual(
        calls.map(({ url, method, authorization }) => [url, method, authorization]),
        [
          [BUILDS, "GET", `Bearer ${TOKEN}`],
          [HOOK, "POST", null],
        ],
      );
    });
  }

  for (const outcome of ["success", null, "cancelled", "skipped"]) {
    test(`no retry for an older failure or a failed preview when the latest main build is ${outcome ?? "running"}`, async () => {
      stubCloudflare([listed(history(preview("fail"), [outcome], ["fail"]))]);
      await run(EVERY_THREE_HOURS);
      assert.deepEqual(urls(), [BUILDS]);
    });
  }

  test("no build of main in the list: no rebuild", async () => {
    stubCloudflare([listed(history(preview("fail")))]);
    await run(EVERY_THREE_HOURS);
    assert.deepEqual(urls(), [BUILDS]);
  });

  test("Cloudflare refuses the token: warn and leave the deploy hook alone", async () => {
    stubCloudflare([refusal(401, "Invalid token")]);
    await run(EVERY_THREE_HOURS);
    assert.deepEqual(urls(), [BUILDS]);
    assert.match(warnings[0], /Cloudflare returned 401/);
  });

  for (const missing of ["CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_API_TOKEN"]) {
    test(`without ${missing}, warn and make no requests`, async () => {
      stubCloudflare([listed(history(["fail"]))]);
      await run(EVERY_THREE_HOURS, { ...scheduledEnv, [missing]: undefined });
      assert.deepEqual(calls, []);
      assert.match(warnings[0], new RegExp(missing));
    });
  }
});

describe("the failed builds before a successful one", () => {
  const before = (...rows) => failedBefore({ builds: history(...rows), more: false }, THIS);

  test("one failed build, then this one: 1", () => {
    assert.deepEqual(before(this_(), ["fail"], ["success"]), { failed: 1, orMore: false });
  });

  test("several failed builds in a row are all counted, as far back as the last success and no further", () => {
    assert.deepEqual(before(this_(), ["fail"], ["fail"], ["fail"], ["success"], ["fail"], ["fail"]), { failed: 3, orMore: false });
  });

  test("the build before it succeeded too: 0, however many failed before that", () => {
    assert.deepEqual(before(this_(), ["success"]), { failed: 0, orMore: false });
    assert.deepEqual(before(this_(), ["success"], ["fail"], ["fail"], ["success"]), { failed: 0, orMore: false });
  });

  test("preview builds between them are passed over, whether they failed or succeeded", () => {
    assert.deepEqual(before(this_(), preview("fail"), ["fail"], preview("success"), ["fail"], preview("fail"), ["success"]), { failed: 2, orMore: false });
    // A preview that succeeded does not end the count, and one that failed does not start one.
    assert.deepEqual(before(this_(), preview("success"), ["fail"], ["success"]), { failed: 1, orMore: false });
    assert.deepEqual(before(this_(), preview("fail"), preview("fail"), ["success"], ["fail"]), { failed: 0, orMore: false });
  });

  test("the builds of a real day: three failures of main among a branch's, then the timer's build that succeeded", () => {
    // 25 December 2026, from the push that broke the build to the timer's build after the feed came back.
    const builds = history(
      ["success"],
      ["success"],
      this_(),
      preview("fail"),
      ["fail"],
      ["fail"],
      ["fail"],
      preview("fail"),
      preview("fail"),
      ["success"],
      preview("success"),
    );
    assert.deepEqual(failedBefore({ builds, more: true }, THIS), { failed: 3, orMore: false });
  });

  test("builds newer than this one say nothing about what came before it", () => {
    assert.deepEqual(before(["fail"], ["fail"], this_(), ["success"]), { failed: 0, orMore: false });
    assert.deepEqual(before(["success"], this_(), ["fail"], ["success"]), { failed: 1, orMore: false });
  });

  test("builds that neither failed nor succeeded are passed over: cancelled, skipped, still running", () => {
    assert.deepEqual(before(this_(), ["cancelled"], ["fail"], ["skipped"], [null], ["fail"], ["success"]), { failed: 2, orMore: false });
    assert.deepEqual(before(this_(), ["cancelled"], ["skipped"], [null], ["success"], ["fail"]), { failed: 0, orMore: false });
  });

  test("a build that Workers Builds ended itself counts as failed", () => {
    assert.deepEqual(before(this_(), ["terminated"], ["success"]), { failed: 1, orMore: false });
  });

  test("before means finished before, not started before", () => {
    // The build that succeeded started after the one that failed, and is listed above it, but it finished first: the failure is the later news.
    assert.deepEqual(before(this_(), ["success", { finished: -170 }], ["fail", { finished: -165 }], ["success"]), { failed: 1, orMore: false });
    // A build that started before this one and failed after it had succeeded is not before it.
    assert.deepEqual(before(this_("success", { finished: 1 }), ["fail", { finished: 2 }], ["success"]), { failed: 0, orMore: false });
    // One that started after this one and failed before it had succeeded is.
    assert.deepEqual(before(["fail", { finished: 1 }], this_("success", { finished: 2 }), ["success"]), { failed: 1, orMore: false });
  });

  test("a list that ends before a success: the count so far, and whether older builds were left unread", () => {
    const builds = history(this_(), ["fail"], preview("success"), ["fail"]);
    assert.deepEqual(failedBefore({ builds, more: true }, THIS), { failed: 2, orMore: true });
    // The site's first builds: there is nothing older to read.
    assert.deepEqual(failedBefore({ builds, more: false }, THIS), { failed: 2, orMore: false });
    assert.deepEqual(failedBefore({ builds: history(this_()), more: true }, THIS), { failed: 0, orMore: true });
  });

  test("null when the list does not have this build as a finished, successful build of main", () => {
    assert.equal(before(["success"], ["fail"], ["success"]), null);
    assert.equal(before(), null);
    assert.equal(before(this_("fail"), ["fail"], ["success"]), null);
    assert.equal(before(this_(null), ["fail"], ["success"]), null);
    assert.equal(before(this_("success", { branch: "claude/some-branch" }), ["fail"], ["success"]), null);
    const [unfinished, ...rest] = history(this_(), ["fail"], ["success"]);
    assert.equal(failedBefore({ builds: [{ ...unfinished, stopped_on: null }, ...rest], more: false }, THIS), null);
    assert.equal(failedBefore({ builds: [{ ...unfinished, stopped_on: "soon" }, ...rest], more: false }, THIS), null);
  });

  test("entries that are not builds are passed over", () => {
    const [current, ...rest] = history(this_(), ["fail"], ["success"]);
    assert.deepEqual(failedBefore({ builds: [null, current, "a build", {}, { build_trigger_metadata: null }, 7, ...rest], more: false }, THIS), {
      failed: 1,
      orMore: false,
    });
  });

  test("the list is left as it was given", () => {
    const builds = history(["fail", { finished: 1 }], this_("success", { finished: 2 }), ["success"]);
    const copy = structuredClone(builds);
    assert.deepEqual(failedBefore({ builds, more: false }, THIS), { failed: 1, orMore: false });
    assert.deepEqual(builds, copy);
  });
});

describe("the site's builds, listed by Cloudflare", () => {
  test("are asked for once, by the site's tag, a hundred at most, with the token and a time limit", async () => {
    const builds = history(this_(), ["fail"], ["success"]);
    stubCloudflare([listed(builds)]);
    assert.deepEqual(await siteBuilds("acc0unt", TOKEN), { builds, more: false });
    assert.deepEqual(urls(), [BUILDS]);
    assert.equal(calls[0].method, "GET");
    assert.equal(calls[0].authorization, `Bearer ${TOKEN}`);
    assert.ok(calls[0].signal instanceof AbortSignal, "The request for the list has a time limit.");
  });

  test("say whether the site has older builds than these, and are taken to have them unless Cloudflare says not", async () => {
    const builds = history(this_(), ["fail"]);
    stubCloudflare([listed(builds, { total: 172 })]);
    assert.equal((await siteBuilds("acc0unt", TOKEN)).more, true);
    stubCloudflare([() => Response.json({ success: true, result: builds })]);
    assert.equal((await siteBuilds("acc0unt", TOKEN)).more, true);
    stubCloudflare([() => Response.json({ success: true, result: [], result_info: { total_count: 0 } })]);
    assert.deepEqual(await siteBuilds("acc0unt", TOKEN), { builds: [], more: false });
  });

  test("the account is written into the address as text, never as more of the address", async () => {
    stubCloudflare([listed([])]);
    await siteBuilds("acc/../0unt?page=2#", TOKEN);
    assert.deepEqual(urls(), [BUILDS.replace("acc0unt", "acc%2F..%2F0unt%3Fpage%3D2%23")]);
  });

  test("a refusal rejects, with what Cloudflare said", async () => {
    stubCloudflare([refusal(401, "Invalid token")]);
    await assert.rejects(siteBuilds("acc0unt", TOKEN), /^Error: Cloudflare returned 401: Invalid token$/);
    stubCloudflare([() => new Response("bad gateway", { status: 502 })]);
    await assert.rejects(siteBuilds("acc0unt", TOKEN), /^Error: Cloudflare returned 502$/);
  });

  test("an answer that is not a list of builds rejects", async () => {
    for (const answer of [
      () => new Response("<html>hello</html>"),
      () => Response.json({ success: true, result: null }),
      () => Response.json({ success: true, result: { builds: [] } }),
      page(feedDown()),
      () => Response.json(null),
    ]) {
      stubCloudflare([answer]);
      await assert.rejects(siteBuilds("acc0unt", TOKEN), /^Error: Cloudflare returned 200, and not a list of builds$/);
    }
  });

  test("running out of time rejects", async () => {
    stubCloudflare([timedOut]);
    await assert.rejects(siteBuilds("acc0unt", TOKEN), { name: "TimeoutError" });
  });
});

describe("what Slack is told when the build works again", () => {
  test("after one failed build: that it succeeded, after how many, who started it, its log and the site", () => {
    assert.equal(
      recoveryMessage(succeeded(), { failed: 1, orMore: false }),
      [
        ":large_green_circle: *The website’s build succeeded* after 1 failed build, so the site is up to date again.",
        "• Started by the rebuild timer",
        `• <${LOG_PAGE}|The build’s log>`,
        "• <https://www.christcentraleastbay.com/|The site>",
      ].join("\n"),
    );
  });

  test("after several: how many, and the commit if a push started the build", () => {
    const text = recoveryMessage(succeeded({ buildTriggerSource: "push_event" }), { failed: 3, orMore: false });
    assert.match(text, /^:large_green_circle: \*The website’s build succeeded\* after 3 failed builds, so the site is up to date again\.\n/);
    assert.match(text, /\n• Started by a push to main \(commit abc123d\)\n/);
    assert.match(recoveryMessage(succeeded({ buildTriggerSource: "retry" }), { failed: 2, orMore: false }), /\n• Started by someone, by hand\n/);
  });

  test("after more than could be counted: at least as many as were", () => {
    assert.match(recoveryMessage(succeeded(), { failed: 41, orMore: true }), /succeeded\* after at least 41 failed builds, so/);
    assert.match(recoveryMessage(succeeded(), { failed: 1, orMore: true }), /succeeded\* after at least 1 failed build, so/);
  });

  test("nothing when no failed build came before, or what came before is not known", () => {
    assert.equal(recoveryMessage(succeeded(), { failed: 0, orMore: false }), null);
    assert.equal(recoveryMessage(succeeded(), { failed: 0, orMore: true }), null);
    assert.equal(recoveryMessage(succeeded(), null), null);
    assert.equal(recoveryMessage(succeeded(), undefined), null);
    assert.equal(recoveryMessage(succeeded(), {}), null);
  });

  test("nothing for a build that failed, a preview build, or another Worker's build", () => {
    const three = { failed: 3, orMore: false };
    assert.equal(recoveryMessage(failed(), three), null);
    assert.equal(recoveryMessage(succeeded({ branch: "claude/some-branch" }), three), null);
    assert.equal(recoveryMessage(succeeded({ workerName: "christcentraleastbay-monthly-rebuild" }), three), null);
    assert.equal(recoveryMessage(failed({ type: "cf.workersBuilds.worker.build.canceled" }), three), null);
    assert.equal(recoveryMessage("not an event", three), null);
    assert.equal(recoveryMessage(undefined, three), null);
    // And a build that succeeded is no failure.
    assert.equal(failureMessage(succeeded()), null);
  });
});

describe("a successful build from the queue", () => {
  const env = { SLACK_WEBHOOK_URL: SLACK, CLOUDFLARE_API_TOKEN: TOKEN };
  const UNTOLD = `so Slack is not told whether build ${THIS} succeeded after failed builds`;

  test("after one failed build: the site's builds are listed, and Slack is told once", async () => {
    stubCloudflare([listed(history(this_(), ["fail"], ["success"]))]);
    const batch = batchOf(succeeded());
    await worker.queue(batch, env);
    assert.deepEqual(urls(), [BUILDS, SLACK]);
    assert.deepEqual(posts, [recoveryMessage(succeeded(), { failed: 1, orMore: false })]);
    assert.match(posts[0], /^:large_green_circle: \*The website’s build succeeded\* after 1 failed build, /);
    assert.deepEqual(batch.acked, [0]);
    assert.deepEqual(warnings, []);
    assert.deepEqual(logs, [`Told Slack that build ${THIS} succeeded after 1 that failed`]);
  });

  test("after several failed builds in a row: Slack is told how many", async () => {
    stubCloudflare([listed(history(this_(), ["fail"], ["fail"], ["fail"], ["fail"], ["success"], ["fail"]))]);
    const batch = batchOf(succeeded({ buildTriggerSource: "push_event" }));
    await worker.queue(batch, env);
    assert.deepEqual(posts, [recoveryMessage(succeeded({ buildTriggerSource: "push_event" }), { failed: 4, orMore: false })]);
    assert.match(posts[0], /after 4 failed builds, .*\n• Started by a push to main \(commit abc123d\)\n/);
    assert.deepEqual(batch.acked, [0]);
  });

  test("with preview builds among them: only the builds of main are counted", async () => {
    stubCloudflare([
      listed(history(preview("success"), this_(), preview("fail"), ["fail"], preview("success"), preview("fail"), ["fail"], ["success"], preview("fail")), {
        total: 172,
      }),
    ]);
    await worker.queue(batchOf(succeeded()), env);
    assert.deepEqual(posts, [recoveryMessage(succeeded(), { failed: 2, orMore: false })]);
  });

  test("after more failed builds than the list holds: Slack is told at least how many", async () => {
    stubCloudflare([listed(history(this_(), ["fail"], preview("fail"), ["fail"], ["fail"]), { total: 172 })]);
    await worker.queue(batchOf(succeeded()), env);
    assert.match(posts[0], /succeeded\* after at least 3 failed builds, /);
  });

  test("after a build that succeeded: the list is read and nothing is posted", async () => {
    for (const rows of [
      [this_(), ["success"], ["fail"], ["fail"]],
      [this_(), preview("fail"), ["success"]],
      [["fail"], this_(), ["cancelled"], ["success"]],
    ]) {
      stubCloudflare([listed(history(...rows))]);
      const batch = batchOf(succeeded());
      await worker.queue(batch, env);
      assert.deepEqual(urls(), [BUILDS]);
      assert.deepEqual(posts, []);
      assert.deepEqual(batch.acked, [0]);
    }
    assert.deepEqual(warnings, []);
    assert.deepEqual(logs, []);
  });

  test("a preview build that succeeded, or another Worker's: nothing is asked for and nothing is posted", async () => {
    stubCloudflare([listed(history(this_(), ["fail"], ["success"]))]);
    const batch = batchOf(succeeded({ branch: "claude/some-branch" }), succeeded({ workerName: "christcentraleastbay-monthly-rebuild" }));
    await worker.queue(batch, env);
    assert.deepEqual(calls, []);
    assert.deepEqual(batch.acked, [0, 1]);
    assert.deepEqual(warnings, []);
  });

  test("the token goes to Cloudflare and nowhere else", async () => {
    stubCloudflare([listed(history(this_(), ["fail"], ["success"]))]);
    await worker.queue(batchOf(succeeded()), env);
    assert.deepEqual(
      calls.map((call) => [new URL(call.url).host, call.authorization]),
      [
        ["api.cloudflare.com", `Bearer ${TOKEN}`],
        ["hooks.slack.example", null],
      ],
    );
    assert.ok(!posts[0].includes(TOKEN));
    assert.ok(!logs.join("\n").includes(TOKEN));
  });

  test("without the token nothing is asked for or posted, and the Worker's own log says why", async () => {
    stubCloudflare([listed(history(this_(), ["fail"], ["success"]))]);
    const batch = batchOf(succeeded());
    await worker.queue(batch, { SLACK_WEBHOOK_URL: SLACK });
    assert.deepEqual(calls, []);
    assert.deepEqual(batch.acked, [0]);
    assert.deepEqual(warnings, [`CLOUDFLARE_API_TOKEN secret is not set, ${UNTOLD}`]);
  });

  for (const [what, answers, why] of [
    ["Cloudflare refuses the token", [refusal(401, "Invalid token")], "Error: Cloudflare returned 401: Invalid token"],
    ["Cloudflare is down", [() => new Response("bad gateway", { status: 502 })], "Error: Cloudflare returned 502"],
    ["Cloudflare does not answer in time", [timedOut], "TimeoutError: The operation was aborted due to timeout"],
    ["the network fails", [() => Promise.reject(new TypeError("fetch failed"))], "TypeError: fetch failed"],
    ["Cloudflare answers with something else", [() => new Response("<html>")], "Error: Cloudflare returned 200, and not a list of builds"],
  ]) {
    test(`${what}: nothing is posted, the list is not asked for again, and the Worker's own log says why`, async () => {
      stubCloudflare(answers);
      const batch = batchOf(succeeded());
      await worker.queue(batch, env);
      assert.deepEqual(urls(), [BUILDS]);
      assert.deepEqual(posts, []);
      assert.deepEqual(batch.acked, [0], "Acknowledged, so the queue does not deliver it again.");
      assert.deepEqual(warnings, [`Could not list the site's builds, ${UNTOLD}: ${why}`]);
    });
  }

  for (const [what, rows] of [
    ["is not in the list", [["success"], ["fail"], ["success"]]],
    ["is in the list as a failed build", [this_("fail"), ["fail"], ["success"]]],
    ["is in the list as still running", [this_(null), ["fail"], ["success"]]],
    ["is in the list as a preview build", [this_("success", { branch: "claude/some-branch" }), ["fail"], ["success"]]],
  ]) {
    test(`a build that ${what}: nothing is posted, and the Worker's own log says why`, async () => {
      stubCloudflare([listed(history(...rows))]);
      const batch = batchOf(succeeded());
      await worker.queue(batch, env);
      assert.deepEqual(urls(), [BUILDS]);
      assert.deepEqual(posts, []);
      assert.deepEqual(batch.acked, [0]);
      assert.deepEqual(warnings, [`The site's last 100 builds do not have this one as a finished, successful build of main, ${UNTOLD}`]);
    });
  }

  test("an event that does not say whose build it was: nothing is asked for or posted", async () => {
    stubCloudflare([listed(history(this_(), ["fail"], ["success"]))]);
    const event = succeeded();
    delete event.metadata;
    const batch = batchOf(event);
    await worker.queue(batch, env);
    assert.deepEqual(calls, []);
    assert.deepEqual(batch.acked, [0]);
    assert.deepEqual(warnings, [`The event does not say which build of which account it is about, ${UNTOLD}`]);
  });

  test("Slack refusing the post fails the run with the message unacknowledged, so the queue sends it again", async () => {
    stubCloudflare([listed(history(this_(), ["fail"], ["success"]))], { slack: { status: 500, body: "no" } });
    const batch = batchOf(succeeded());
    await assert.rejects(worker.queue(batch, env), /^Error: Slack returned 500: no$/);
    assert.deepEqual(batch.acked, []);
  });

  test("a failed build and the build that succeeded after it, in one batch: Slack is told of each, in order", async () => {
    stubCloudflare([page(feedDown()), page([]), listed(history(this_(), ["fail"], ["success"]))]);
    const batch = batchOf(failed(), succeeded());
    await worker.queue(batch, env);
    assert.deepEqual(urls(), [LOGS, `${LOGS}?cursor=${END}`, SLACK, BUILDS, SLACK]);
    assert.deepEqual(posts, [failureMessage(failed(), { found: "first error", text: FEED_DOWN }), recoveryMessage(succeeded(), { failed: 1, orMore: false })]);
    assert.deepEqual(batch.acked, [0, 1]);
  });

  test("a list that cannot be read does not cost a failed build in the same batch its post", async () => {
    stubCloudflare([refusal(403, "Forbidden")]);
    const batch = batchOf(succeeded(), failed());
    await worker.queue(batch, env);
    assert.deepEqual(posts, [failureMessage(failed())]);
    assert.deepEqual(batch.acked, [0, 1]);
  });
});
