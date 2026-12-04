const unsafe = new Set(["__proto__", "constructor", "prototype"]);
const plain = (v) =>
  v !== null &&
  typeof v === "object" &&
  Object.getPrototypeOf(v) === Object.prototype;
function copy(value, seen = new Set()) {
  if (Array.isArray(value) || plain(value)) {
    if (seen.has(value)) throw Error("Variant data must not be circular");
    seen.add(value);
    const out = Array.isArray(value)
      ? value.map((v) => copy(v, seen))
      : Object.fromEntries(
          Object.entries(value).map(([k, v]) => {
            if (unsafe.has(k)) throw Error("Unsafe variant key");
            return [k, copy(v, seen)];
          }),
        );
    seen.delete(value);
    return out;
  }
  if (
    value === undefined ||
    value === null ||
    ["string", "boolean"].includes(typeof value) ||
    (typeof value === "number" && Number.isFinite(value))
  )
    return value;
  throw Error(
    "Variant data must be plain finite data; behaviors belong in named slots",
  );
}
function merge(base, override) {
  const out = copy(base);
  if (!plain(override)) throw Error("Variant override must be a plain object");
  for (const [k, v] of Object.entries(override)) {
    if (unsafe.has(k)) throw Error("Unsafe variant key");
    out[k] = plain(v) && plain(out[k]) ? merge(out[k], v) : copy(v);
  }
  return out;
}
function freeze(v) {
  if (v && typeof v === "object") {
    Object.values(v).forEach(freeze);
    Object.freeze(v);
  }
  return v;
}
// Data inheritance and explicit behavior slots. No globals, timers, renderer or default UI.
export function createVariantLibrary({
  base,
  variants = {},
  slots = {},
  validate = () => {},
}) {
  const baseline = freeze(copy(base)),
    recipes = new Map(
      Object.entries(variants).map(([id, value]) => [id, freeze(copy(value))]),
    ),
    defaults = { ...slots };
  if (Object.values(defaults).some((v) => typeof v !== "function"))
    throw Error("Behavior slots must be functions");
  return Object.freeze({
    resolve(id, { data = {}, behaviors = {} } = {}) {
      if (!recipes.has(String(id))) throw Error("Unknown variant: " + id);
      for (const [k, v] of Object.entries(behaviors))
        if (
          unsafe.has(k) ||
          !Object.hasOwn(defaults, k) ||
          typeof v !== "function"
        )
          throw Error("Unknown/invalid behavior slot: " + k);
      const config = freeze(
        merge(merge(baseline, recipes.get(String(id))), data),
      );
      if (validate(config) === false)
        throw Error("Variant validation failed: " + id);
      return Object.freeze({
        id: String(id),
        data: config,
        behaviors: Object.freeze({ ...defaults, ...behaviors }),
      });
    },
    ids: () => [...recipes.keys()],
  });
}
