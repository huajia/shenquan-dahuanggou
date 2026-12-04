import crypto from "node:crypto";
import path from "node:path";
// A stable public project identity, not a secret, encryption key or scanner bypass.
export function projectVariant(profile = {}, root) {
  const mode = profile.mode ?? "project";
  if (!["size", "project"].includes(mode)) throw Error("Unknown variant mode");
  const id = profile.id ?? path.basename(path.resolve(root));
  if (typeof id !== "string" || !id.trim() || id.length > 128)
    throw Error("A stable project variant id is required");
  const seed = crypto.createHash("sha256").update(id).digest();
  function shuffle(text, salt) {
    const a = [...text];
    let counter = 0;
    for (let i = a.length - 1; i > 0; i--) {
      const b = crypto
          .createHash("sha256")
          .update(seed)
          .update(salt + counter++)
          .digest(),
        j = b.readUInt32LE(0) % (i + 1);
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a.join("");
  }
  const first = shuffle(
      "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ$_",
      "first",
    ),
    rest = shuffle(
      "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ$_0123456789",
      "rest",
    );
  const nth_identifier = {
    get(n) {
      let name = first[n % first.length];
      n = Math.floor(n / first.length);
      while (n > 0) {
        n--;
        name += rest[n % rest.length];
        n = Math.floor(n / rest.length);
      }
      return name;
    },
  };
  return {
    mode,
    id,
    mangle:
      mode === "project"
        ? { toplevel: true, nth_identifier }
        : { toplevel: true },
  };
}
