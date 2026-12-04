import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { SpriteAtlas, drawAtlasFrame } from "../src/sprite-atlas.mjs";
import { buildTextureAtlas } from "../tools/build-texture-atlas.mjs";
const python =
  process.env.QA_PYTHON ??
  (process.platform === "win32" ? "python" : "python3");
test("atlas validates decoded dimensions and budgets, returns immutable frame UVs, and releases owned references", () => {
  const manifest = {
      schema: 1,
      pages: [{ file: "page-0.png", width: 8, height: 4 }],
      frames: { red: { page: 0, x: 2, y: 1, width: 3, height: 2 } },
    },
    image = { width: 8, height: 4 };
  const atlas = new SpriteAtlas(manifest, [image]),
    frame = atlas.frame("red"),
    calls = [];
  assert.deepEqual(frame.uv, [0.25, 0.25, 0.625, 0.75]);
  drawAtlasFrame({ drawImage: (...args) => calls.push(args) }, frame, 0, 0);
  assert.deepEqual(calls[0], [image, 2, 1, 3, 2, 0, 0, 3, 2]);
  assert.throws(() => (frame.uv[0] = 0));
  assert.throws(() => atlas.frame("missing"));
  assert.throws(() => new SpriteAtlas(manifest, [{ width: 0, height: 0 }]));
  assert.throws(
    () => new SpriteAtlas(manifest, [image], { maxTextureBytes: 100 }),
  );
  assert.throws(
    () =>
      new SpriteAtlas(
        {
          ...manifest,
          frames: { bad: { page: 0, x: 7, y: 0, width: 2, height: 1 } },
        },
        [image],
      ),
  );
  atlas.dispose();
  assert.equal(atlas.frames.size, 0);
  assert.throws(() => atlas.frame("red"));
});
const pillowReady =
  spawnSync(python, ["-c", 'import PIL;assert PIL.__version__=="13.0.0"'], {
    windowsHide: true,
  }).status === 0;
test(
  "lossless atlas builds deterministically, extrudes alpha edges, rejects overflow and never overwrites originals",
  {
    skip: !pillowReady
      ? "Optional tool test: install Pillow 13.0.0 and configure QA_PYTHON"
      : false,
  },
  () => {
    const base = path.resolve("work"),
      root = fs.mkdtempSync(path.join(base, "atlas-test-"));
    try {
      const create = spawnSync(
        python,
        [
          "-c",
          "from PIL import Image; import sys; from pathlib import Path; p=Path(sys.argv[1]); a=Image.new('RGBA',(3,2),(255,0,0,128)); a.putpixel((1,1),(12,34,56,0)); a.save(p/'red.png'); Image.new('RGBA',(2,3),(0,0,255,255)).save(p/'blue.png')",
          root,
        ],
        { encoding: "utf8", windowsHide: true },
      );
      assert.equal(create.status, 0, create.stderr);
      const plan = path.join(root, "plan.json"),
        data = {
          root,
          maxSide: 16,
          padding: 2,
          images: [
            { id: "red", source: "red.png" },
            { id: "blue", source: "blue.png" },
          ],
        };
      fs.writeFileSync(plan, JSON.stringify(data));
      const one = buildTextureAtlas({ plan, output: path.join(root, "one") }),
        two = buildTextureAtlas({ plan, output: path.join(root, "two") });
      assert.equal(one.frames, 2);
      assert.deepEqual(one.sourceSha256, two.sourceSha256);
      assert.deepEqual(
        fs.readFileSync(path.join(root, "one/page-0.png")),
        fs.readFileSync(path.join(root, "two/page-0.png")),
      );
      const verify = spawnSync(
        python,
        [
          "-c",
          "from PIL import Image; import json,sys; from pathlib import Path; p=Path(sys.argv[1]); m=json.loads((p/'one/atlas.json').read_text()); f=m['frames']['red']; im=Image.open(p/'one/page-0.png'); src=Image.open(p/'red.png'); assert im.crop((f['x'],f['y'],f['x']+3,f['y']+2)).tobytes()==src.tobytes(); assert im.getpixel((f['x']-2,f['y']))==src.getpixel((0,0)); assert im.getpixel((f['x']-1,f['y']-1))==src.getpixel((0,0))",
          root,
        ],
        { encoding: "utf8", windowsHide: true },
      );
      assert.equal(verify.status, 0, verify.stderr);
      assert.throws(
        () => buildTextureAtlas({ plan, output: path.join(root, "one") }),
        /new project directory/,
      );
      data.maxTextureBytes = 4;
      fs.writeFileSync(plan, JSON.stringify(data));
      assert.throws(
        () => buildTextureAtlas({ plan, output: path.join(root, "over") }),
        /memory budget/,
      );
      assert.equal(fs.existsSync(path.join(root, "over")), false);
      data.maxTextureBytes = 1024;
      data.images[0].source = "../escape.png";
      fs.writeFileSync(plan, JSON.stringify(data));
      assert.throws(
        () => buildTextureAtlas({ plan, output: path.join(root, "escape") }),
        /escapes project/,
      );
      data.images[0].source = "red.png";
      fs.writeFileSync(plan, JSON.stringify(data));
      const profile = spawnSync(
        python,
        [
          "-c",
          "from PIL import Image,ImageCms; from pathlib import Path; import sys; p=Path(sys.argv[1]); im=Image.open(p/'blue.png').copy(); icc=ImageCms.ImageCmsProfile(ImageCms.createProfile('sRGB')).tobytes(); im.save(p/'blue.png',icc_profile=icc)",
          root,
        ],
        { encoding: "utf8", windowsHide: true },
      );
      assert.equal(profile.status, 0, profile.stderr);
      assert.throws(
        () => buildTextureAtlas({ plan, output: path.join(root, "mixed") }),
        /Mixed color profiles/,
      );
    } finally {
      if (!fs.realpathSync(root).startsWith(fs.realpathSync(base) + path.sep))
        throw Error("Unsafe fixture cleanup");
      fs.rmSync(root, { recursive: true, force: true });
    }
  },
);
