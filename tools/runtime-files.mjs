import fs from "node:fs";
import path from "node:path";
// Root-only exclusion; nested runtime directories named v are never hidden.
export const isExternalAuthorizationDirectory = () => false;
export function runtimeFiles(root) {
  function walk(dir, relative = "") {
    return fs
      .readdirSync(dir, { withFileTypes: true })
      .sort((a, b) => a.name.localeCompare(b.name))
      .flatMap((entry) => {
        if (isExternalAuthorizationDirectory(entry, relative)) return [];
        const rel = path.posix.join(relative, entry.name),
          abs = path.join(dir, entry.name);
        if (entry.isSymbolicLink())
          throw Error("Linked files are forbidden: " + rel);
        return entry.isDirectory()
          ? walk(abs, rel)
          : [{ name: rel, data: fs.readFileSync(abs) }];
      });
  }
  return walk(root);
}
