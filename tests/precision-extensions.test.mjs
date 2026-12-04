import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  clientToLogical,
  logicalToClient,
  snapPaintPixel,
} from "../src/coordinate-space.mjs";
import { shapeContains } from "../src/visible-targets.mjs";
import { createVariantLibrary } from "../src/definition-variants.mjs";
import { PluginRegistry } from "../src/plugin-registry.mjs";
test("fractional layout round trips; hidden zero-size canvases cannot produce finite hit coordinates", () => {
  for (const width of [320.25, 390.5, 820.125])
    for (const height of [520.3, 844.9, 1180.1])
      for (const paddingX of [0, 15.625]) {
        const rect = { left: 13.37, top: 29.11, width, height },
          space = { width: 390, height: 844.125, paddingX };
        for (const point of [
          { x: 0, y: 0 },
          { x: 195.125, y: 422.0625 },
          { x: 390, y: 844.125 },
        ]) {
          const round = clientToLogical(
            logicalToClient(point, rect, space),
            rect,
            space,
          );
          assert.ok(Math.abs(round.x - point.x) < 1e-10);
          assert.ok(Math.abs(round.y - point.y) < 1e-10);
        }
      }
  assert.equal(
    clientToLogical(
      { x: 0, y: 0 },
      { left: 0, top: 0, width: 0, height: 100 },
      { width: 390, height: 520 },
    ),
    null,
  );
  assert.equal(snapPaintPixel(10.35, 2), 10.5);
  for (const size of [1e-3, 40, 10000]) {
    const angle = 0.81,
      shape = { x: 312.4, y: 273.8, width: size, height: size, angle };
    const edge = {
      x: shape.x + (Math.cos(angle) * size) / 2,
      y: shape.y + (Math.sin(angle) * size) / 2,
    };
    assert.equal(shapeContains(shape, edge), true);
    assert.equal(
      shapeContains(shape, {
        x: edge.x + Math.cos(angle) * 0.01,
        y: edge.y + Math.sin(angle) * 0.01,
      }),
      false,
    );
  }
  assert.equal(
    shapeContains(
      {
        points: [
          { x: 0, y: 0 },
          { x: 1e6, y: 0 },
          { x: 0, y: 1e6 },
        ],
      },
      { x: 500000, y: 0 },
    ),
    true,
  );
  assert.equal(
    shapeContains({ width: -10, height: 10, x: 0, y: 0 }, { x: 0, y: 0 }),
    false,
  );
});
test("variants isolate data and replace arrays; named behavior overrides cannot silently introduce misspelled hooks", () => {
  const base = { actors: { count: 3, colors: ["a", "b"] }, duration: 10 },
    source = { long: { actors: { count: 18 } } };
  const v = createVariantLibrary({
    base,
    variants: source,
    slots: { score: (n) => n },
    validate: (d) => d.duration > 0,
  });
  source.long.actors.count = 99;
  const a = v.resolve("long", {
      data: { actors: { colors: ["x"] } },
      behaviors: { score: (n) => n * 2 },
    }),
    b = v.resolve("long");
  assert.equal(a.data.actors.count, 18);
  assert.deepEqual(a.data.actors.colors, ["x"]);
  assert.deepEqual(b.data.actors.colors, ["a", "b"]);
  assert.equal(a.behaviors.score(2), 4);
  assert.equal(base.actors.count, 3);
  assert.throws(() => (a.data.actors.count = 5));
  assert.throws(() => v.resolve("bad"));
  assert.throws(() => v.resolve("long", { behaviors: { unknown() {} } }));
  assert.throws(() => v.resolve("long", { data: { duration: -1 } }));
  assert.throws(() =>
    v.resolve("long", { data: JSON.parse('{"__proto__":{}}') }),
  );
});
test("failed plugin registration rolls back resources; dependencies prevent premature unload; throwing cleanup cannot retain capabilities", () => {
  const r = new PluginRegistry(),
    clean = [];
  assert.throws(
    () =>
      r.install({
        id: "bad",
        install(ctx, scope) {
          scope.own(() => clean.push("clean"));
        },
        register(api) {
          api.provide("bad", "cap", 1);
          throw Error("boom");
        },
      }),
    /boom/,
  );
  assert.equal(r.get("cap"), undefined);
  assert.deepEqual(clean, ["clean"]);
  r.install({
    id: "core",
    install() {},
    register(api) {
      api.provide("core", "cap", 3);
    },
  });
  r.install({
    id: "child",
    requires: ["core"],
    install() {
      return () => clean.push("child");
    },
    register() {},
  });
  assert.throws(() => r.uninstall("core"), /required/);
  r.dispose();
  assert.equal(r.plugins.size, 0);
  assert.equal(r.capabilities.size, 0);
  assert.throws(() => r.install({}), /disposed/);
  const broken = new PluginRegistry();
  broken.install({
    id: "bad-cleanup",
    install() {},
    register(api) {
      api.provide("bad-cleanup", "x", 1);
    },
    uninstall() {
      throw Error("cleanup");
    },
  });
  assert.throws(() => broken.uninstall("bad-cleanup"));
  assert.equal(broken.capabilities.size, 0);
  assert.equal(broken.plugins.size, 0);
});
