import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import {
  configureAssetRevisions,
  resolveAssetURL,
} from "../src/asset-revisions.mjs";
import { createReleaseMonitor } from "../src/release-monitor.mjs";
import {
  planVersionedAssets,
  copyVersionedAssets,
  rewriteAssetReferences,
  finalizeReleaseUpdate,
  auditReleaseUpdate,
} from "../tools/release-update.mjs";
import { auditRelease, packagePolicy } from "../tools/release-audit.mjs";
const work = fileURLToPath(new URL("../work/", import.meta.url)),
  sha = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
const code = "globalThis.ready=true;",
  entrySha = sha(code),
  descriptor = (id = "release-2") => ({
    schema: 1,
    project: "test-work",
    buildId: id,
    version: "1.0.0",
    entry: "app." + entrySha.slice(0, 16) + ".js",
    entryBytes: Buffer.byteLength(code),
    entrySha256: entrySha,
  });
function environment() {
  const events = new EventTarget(),
    document = new EventTarget();
  document.hidden = false;
  return Object.assign(events, { document, navigator: { onLine: true } });
}
function setup(options = {}) {
  const env = options.environment ?? environment(),
    calls = [],
    states = [],
    reloads = [];
  const monitor = createReleaseMonitor({
    project: "test-work",
    buildId: "release-1",
    baseURL: "https://example.test/work/index.html?qa=1#scene",
    intervalMs: 100000,
    timeoutMs: 5000,
    environment: env,
    fetcher: async (url, init) => {
      calls.push({ url, init });
      return new Response(
        url.includes("release.json") ? JSON.stringify(descriptor()) : code,
      );
    },
    onChange: (state) => states.push(state),
    reload: (url) => reloads.push(url),
    ...options,
  });
  return { monitor, env, calls, states, reloads };
}

test("content address plans isolate changed resources and do not mutate source or unrelated URL parameters", () => {
  const root = fs.mkdtempSync(path.join(work, "release-resources-"));
  try {
    fs.mkdirSync(path.join(root, "assets"));
    fs.writeFileSync(path.join(root, "assets/a.webp"), "old");
    fs.writeFileSync(path.join(root, "assets/b.webp"), "same");
    const first = planVersionedAssets({ root });
    fs.writeFileSync(path.join(root, "assets/a.webp"), "new");
    const next = planVersionedAssets({ root });
    assert.notEqual(first.map["assets/a.webp"], next.map["assets/a.webp"]);
    assert.equal(first.map["assets/b.webp"], next.map["assets/b.webp"]);
    const output = path.join(root, "runtime");
    fs.mkdirSync(output);
    copyVersionedAssets(next, output);
    assert.equal(
      fs.readFileSync(path.join(output, next.map["assets/a.webp"]), "utf8"),
      "new",
    );
    assert.equal(
      fs.readFileSync(path.join(root, "assets/a.webp"), "utf8"),
      "new",
    );
    assert.throws(
      () => copyVersionedAssets(first, output),
      /changed during build/,
    );
    const release = configureAssetRevisions(next.map, {
      baseURL: "https://example.test/work/index.html",
      revision: "next",
    });
    assert.equal(
      resolveAssetURL("./assets/a.webp?existing=1#part"),
      "https://example.test/work/" +
        next.map["assets/a.webp"] +
        "?existing=1#part",
    );
    assert.equal(
      resolveAssetURL("https://other.test/assets/a.webp"),
      "https://other.test/assets/a.webp",
    );
    assert.equal(resolveAssetURL("blob:one"), "blob:one");
    assert.equal(resolveAssetURL("./unknown.webp"), "./unknown.webp");
    release();
    assert.equal(resolveAssetURL("./assets/a.webp"), "./assets/a.webp");
    const oldRelease = configureAssetRevisions(first.map, {
        baseURL: "https://example.test/work/",
        revision: "first",
      }),
      newRelease = configureAssetRevisions(next.map, {
        baseURL: "https://example.test/work/",
        revision: "next",
      });
    oldRelease();
    assert.ok(
      resolveAssetURL("./assets/a.webp").includes(next.map["assets/a.webp"]),
    );
    newRelease();
    assert.throws(() =>
      configureAssetRevisions(
        { "assets/a.webp": "../outside.webp" },
        { baseURL: "https://example.test/work/", revision: "bad" },
      ),
    );
    const html =
      '<script src="./app.js"></script><img src="./assets/a.webp"><style>p{background:url(\'./assets/b.webp?x=2\')}</style>';
    const rewritten = rewriteAssetReferences(html, next.map);
    assert.ok(rewritten.includes(next.map["assets/a.webp"]));
    assert.ok(rewritten.includes(next.map["assets/b.webp"] + "?x=2"));
    assert.ok(rewritten.includes('src="./app.js"'));
  } finally {
    assert.equal(path.dirname(fs.realpathSync(root)), fs.realpathSync(work));
    fs.rmSync(root, { recursive: true, force: true });
  }
});
test("finalized release binds HTML and descriptor to exact entry and stylesheet bytes", () => {
  const root = fs.mkdtempSync(path.join(work, "release-final-"));
  try {
    fs.writeFileSync(path.join(root, "app.js"), code);
    fs.writeFileSync(path.join(root, "styles.css"), "body{color:red}");
    fs.writeFileSync(
      path.join(root, "index.html"),
      '<link href="styles.css"><script src="app.js"></script>',
    );
    const info = finalizeReleaseUpdate({
      root,
      project: "test-work",
      buildInfo: { id: "build-1", version: "1.0.0" },
    });
    assert.deepEqual(auditReleaseUpdate(root), []);
    assert.equal(fs.existsSync(path.join(root, "app.js")), false);
    assert.equal(fs.readFileSync(path.join(root, info.entry), "utf8"), code);
    fs.appendFileSync(path.join(root, info.entry), "bad");
    assert.equal(auditReleaseUpdate(root)[0].code, "RELEASE_UPDATE_INVALID");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
test("official identifiers only follow the exact hash-verified entry, never arbitrary hashed vendor scripts", () => {
  const policy = {
    ...packagePolicy,
    project: {
      ...packagePolicy.project,
      forbiddenWords: ["game"],
      officialIdentifiers: [
        {
          value: "showRewardAdByH5Game",
          files: ["app.js"],
          source: "test-policy",
        },
      ],
    },
  };
  const scopedAudit = (root) => auditRelease(root, { policy });
  const root = fs.mkdtempSync(path.join(work, "release-entry-review-"));
  try {
    const source =
      'globalThis.call = bridge => bridge.call("Ad","showRewardAdByH5Game",{});';
    fs.writeFileSync(path.join(root, "app.js"), source);
    fs.writeFileSync(path.join(root, "styles.css"), "body{}");
    fs.writeFileSync(
      path.join(root, "index.html"),
      '<link href="styles.css"><script src="app.js"></script>',
    );
    const info = finalizeReleaseUpdate({
      root,
      project: "test-work",
      buildInfo: { id: "build-1", version: "1.0.0" },
    });
    assert.equal(scopedAudit(root).passed, true);
    assert.equal(scopedAudit(root).reviewedRuntimeEntry.file, info.entry);
    fs.writeFileSync(path.join(root, "vendor.1234567890abcdef.js"), source);
    assert.ok(
      scopedAudit(root).issues.some(
        (row) =>
          row.code === "FORBIDDEN_WORD" && row.file.startsWith("vendor."),
      ),
    );
    fs.appendFileSync(path.join(root, info.entry), "globalThis.changed=true;");
    const report = scopedAudit(root);
    assert.equal(report.reviewedRuntimeEntry, null);
    assert.ok(
      report.issues.some((row) => row.code === "RELEASE_UPDATE_INVALID"),
    );
    assert.ok(
      report.issues.some(
        (row) => row.code === "FORBIDDEN_WORD" && row.file === info.entry,
      ),
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
test("checks bypass stale descriptor caches, verify the complete new entry, deduplicate and do not automatically navigate", async () => {
  const f = setup();
  try {
    const [one, two] = await Promise.all([
      f.monitor.check(),
      f.monitor.check(),
    ]);
    assert.equal(one.status, "available");
    assert.equal(two.available.buildId, "release-2");
    assert.equal(f.calls.length, 2);
    assert.equal(f.calls[0].init.cache, "no-store");
    assert.equal(f.calls[1].init.cache, "reload");
    assert.ok(f.calls[0].url.includes("?probe="));
    assert.equal(f.reloads.length, 0);
    await f.monitor.check();
    assert.equal(f.calls.length, 3);
    assert.equal(f.states.length, 1);
  } finally {
    f.monitor.dispose();
  }
});
test("missing or corrupt deployments, unrelated works and timeouts cannot produce a false outdated-version prompt", async () => {
  for (const kind of [
    "current",
    "bad-json",
    "different-work",
    "bad-hash",
    "missing",
    "hung",
  ]) {
    const f = setup({
      timeoutMs: 20,
      fetcher: async (url) => {
        if (kind === "hung") return new Promise(() => {});
        if (!url.includes("release.json"))
          return kind === "missing"
            ? new Response("", { status: 404 })
            : new Response("corrupt");
        const next = descriptor(kind === "current" ? "release-1" : "release-2");
        if (kind === "different-work") next.project = "other";
        return new Response(
          kind === "bad-json" ? "broken" : JSON.stringify(next),
        );
      },
    });
    try {
      const state = await f.monitor.check();
      assert.equal(state.status, "current", kind);
      assert.equal(state.available, null, kind);
      assert.equal(f.states.length, kind === "current" ? 1 : 0);
      assert.equal(f.reloads.length, 0);
    } finally {
      f.monitor.dispose();
    }
  }
});
test("a new script without its matching stylesheet is not a ready deployment", async () => {
  const css = "body{color:red}",
    next = {
      ...descriptor(),
      stylesheet: "styles." + sha(css).slice(0, 16) + ".css",
      stylesheetBytes: Buffer.byteLength(css),
      stylesheetSha256: sha(css),
    };
  let published = false;
  const f = setup({
    fetcher: async (url) =>
      new Response(
        url.includes("release.json")
          ? JSON.stringify(next)
          : url.endsWith(".css")
            ? published
              ? css
              : "broken"
            : code,
      ),
  });
  try {
    assert.equal((await f.monitor.check()).status, "current");
    published = true;
    assert.equal((await f.monitor.check()).status, "available");
  } finally {
    f.monitor.dispose();
  }
});
test("a user-requested reload waits for the work safe point, preserves URL state and runs its save hook once", async () => {
  let safe = false,
    saves = 0;
  const f = setup({
    canReload: () => safe,
    beforeReload: async () => {
      saves++;
      await Promise.resolve();
    },
  });
  try {
    await f.monitor.check();
    assert.equal(await f.monitor.requestReload(), false);
    assert.equal(f.monitor.snapshot().status, "waiting");
    assert.equal(f.reloads.length, 0);
    safe = true;
    await Promise.all([f.monitor.safePoint(), f.monitor.safePoint()]);
    assert.equal(saves, 1);
    assert.equal(f.reloads.length, 1);
    const url = new URL(f.reloads[0]);
    assert.equal(url.searchParams.get("qa"), "1");
    assert.equal(url.searchParams.get("release"), "release-2");
    assert.equal(url.hash, "#scene");
    assert.equal(f.monitor.snapshot().status, "reloading");
  } finally {
    f.monitor.dispose();
  }
  const blocked = setup({ beforeReload: () => false });
  try {
    await blocked.monitor.check();
    assert.equal(await blocked.monitor.requestReload(), false);
    assert.equal(blocked.reloads.length, 0);
    assert.equal(blocked.monitor.snapshot().status, "available");
  } finally {
    blocked.monitor.dispose();
  }
});
test("offline, hidden and disposed monitors stop checks and cannot publish late results", async () => {
  const env = environment();
  let finish;
  const f = setup({
    environment: env,
    fetcher: () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  });
  try {
    env.navigator.onLine = false;
    await f.monitor.check();
    assert.equal(f.calls.length, 0);
    env.navigator.onLine = true;
    env.document.hidden = true;
    assert.equal((await f.monitor.check()).status, "current");
    env.document.hidden = false;
    const pending = f.monitor.check();
    f.monitor.dispose();
    finish(new Response(JSON.stringify(descriptor())));
    await pending;
    assert.equal(f.monitor.snapshot().status, "disposed");
    assert.equal(f.states.length, 0);
    assert.equal(await f.monitor.requestReload(), false);
  } finally {
    f.monitor.dispose();
  }
});
