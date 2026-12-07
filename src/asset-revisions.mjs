let active = null;
// Install once at entry, before resource loading. No browser storage is changed.
export function configureAssetRevisions(
  files,
  { baseURL = globalThis.location?.href, revision } = {},
) {
  if (!files) return () => {};
  if (
    typeof files !== "object" ||
    Array.isArray(files) ||
    typeof revision !== "string" ||
    !revision
  )
    throw Error("Invalid resource revision");
  const base = new URL("./", baseURL),
    map = new Map();
  for (const [from, to] of Object.entries(files)) {
    if (
      typeof to !== "string" ||
      from.startsWith("/") ||
      to.startsWith("/") ||
      from.split("/").includes("..") ||
      to.split("/").includes("..")
    )
      throw Error("Invalid revision asset path");
    const target = new URL(to, base);
    if (
      target.origin !== base.origin ||
      !target.pathname.startsWith(base.pathname) ||
      target.search ||
      target.hash
    )
      throw Error("Revision asset escapes its work");
    map.set(from, to);
  }
  const record = { base, map, revision };
  active = record;
  return () => {
    if (active === record) active = null;
  };
}
export function resolveAssetURL(value) {
  if (!active || typeof value !== "string" || /^(?:data|blob):/i.test(value))
    return value;
  let url;
  try {
    url = new URL(value, active.base);
  } catch {
    return value;
  }
  if (
    url.origin !== active.base.origin ||
    !url.pathname.startsWith(active.base.pathname)
  )
    return value;
  let name;
  try {
    name = decodeURIComponent(url.pathname.slice(active.base.pathname.length));
  } catch {
    return value;
  }
  const target = active.map.get(name);
  if (!target) return value;
  const resolved = new URL(target, active.base);
  resolved.search = url.search;
  resolved.hash = url.hash;
  return resolved.href;
}
