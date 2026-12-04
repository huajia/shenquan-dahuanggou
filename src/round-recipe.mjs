// Small finite recipe: variants are data; scene logic stays in registered plugins.
const ids = [
  "bloom",
  "parcel",
  "hatch",
  "lantern",
  "rope",
  "kungfu",
  "shelf",
  "merge",
  "fishing",
  "marble",
  "snack",
  "wipe",
  "stamp",
  "shadow",
  "catch",
  "memory",
];
function crc(bytes) {
  let c = 0xffffffff;
  for (const b of bytes) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
  }
  return (c ^ 0xffffffff) >>> 0;
}
export function encodeRecipe(plan) {
  if (
    !Array.isArray(plan) ||
    !plan.length ||
    plan.length > 16 ||
    plan.some((x) => !ids.includes(x))
  )
    throw Error("编排需要1至16个已注册互动");
  const a = new Uint8Array(7 + plan.length);
  a[0] = plan.some((x) => ids.indexOf(x) > 7)
    ? 3
    : plan.some((x) => ids.indexOf(x) > 4)
      ? 2
      : 1;
  a[1] = plan.length;
  plan.forEach((x, i) => (a[2 + i] = ids.indexOf(x)));
  new DataView(a.buffer).setUint32(
    a.length - 4,
    crc(a.subarray(0, a.length - 4)),
  );
  let binary = "";
  for (const b of a) binary += String.fromCharCode(b);
  return (
    "ST" +
    a[0] +
    "." +
    btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "")
  );
}
export function decodeRecipe(code) {
  if (typeof code !== "string" || !/^ST[123]\.[A-Za-z0-9_-]{10,40}$/.test(code))
    throw Error("编排码格式不支持");
  const raw = code.slice(4).replaceAll("-", "+").replaceAll("_", "/"),
    a = Uint8Array.from(atob(raw), (c) => c.charCodeAt(0));
  if (
    ![1, 2, 3].includes(a[0]) ||
    Number(code[2]) !== a[0] ||
    a[1] < 1 ||
    a[1] > 16 ||
    a.length !== 7 + a[1] ||
    a[2 + a[1]] !== 0 ||
    crc(a.subarray(0, a.length - 4)) !==
      new DataView(a.buffer).getUint32(a.length - 4)
  )
    throw Error("编排码校验失败");
  const plan = Array.from(a.slice(2, 2 + a[1]), (n) =>
    n > (a[0] === 1 ? 4 : a[0] === 2 ? 7 : 15) ? null : ids[n],
  );
  if (plan.some((x) => !x)) throw Error("编排包含未注册互动");
  return plan;
}
