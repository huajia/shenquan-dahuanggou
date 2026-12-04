import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildDocsIndex,
  checkDocsIndex,
  markdownSections,
} from "../tools/docs-index.mjs";
const work = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../work",
);
test("documentation index catches prose changes even without shifted headings, omitted documents and broken local paths", () => {
  const root = fs.mkdtempSync(path.join(work, "docs-index-test-"));
  try {
    fs.mkdirSync(path.join(root, "docs"));
    const source = "# Guide\n\n## Start\nFirst.\n";
    fs.writeFileSync(path.join(root, "docs/guide.md"), source);
    fs.writeFileSync(
      path.join(root, "docs/catalog.json"),
      JSON.stringify({
        documents: [
          {
            group: "Daily",
            path: "docs/guide.md",
            summary: "Commands",
            keywords: ["start"],
            sections: ["Start"],
          },
        ],
      }),
    );
    const generated = buildDocsIndex(root);
    assert.deepEqual(generated.issues, []);
    fs.writeFileSync(path.join(root, "README.md"), generated.readme);
    fs.writeFileSync(path.join(root, "docs/sections.json"), generated.sections);
    assert.equal(checkDocsIndex(root).passed, true);
    fs.writeFileSync(
      path.join(root, "docs/guide.md"),
      source.replace("First", "Other"),
    );
    assert.equal(checkDocsIndex(root).passed, false);
    fs.writeFileSync(path.join(root, "docs/new.md"), "# Unindexed");
    assert.ok(
      buildDocsIndex(root).issues.some((i) =>
        i.includes("missing from catalog"),
      ),
    );
    fs.appendFileSync(
      path.join(root, "docs/guide.md"),
      "\n[broken](missing.md)",
    );
    assert.ok(
      buildDocsIndex(root).issues.some((i) => i.includes("Broken local link")),
    );
  } finally {
    assert.equal(path.dirname(fs.realpathSync(root)), fs.realpathSync(work));
    fs.rmSync(root, { recursive: true, force: true });
  }
});
test("line hints ignore headings embedded in code examples", () => {
  const q = markdownSections(
    "# Title\n```py\n## fake\n```\n## Real\nhello\n## Next\n",
  );
  assert.equal(q.length, 3);
  assert.equal(q[1].start, 5);
  assert.equal(q[1].end, 6);
});
