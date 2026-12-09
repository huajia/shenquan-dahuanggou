// Logical CSS layout sizes, not physical panel pixels or native Safari emulation.
// Reference checked 2026-12-09: https://iosref.com/res (ebelinski/iosref res.md).
export const previewDevices = [
  {
    id: "iphone-se",
    group: "iPhone",
    name: "iPhone SE / 8",
    width: 375,
    height: 667,
  },
  {
    id: "iphone-x",
    group: "iPhone",
    name: "iPhone X / 11 Pro",
    width: 375,
    height: 812,
  },
  {
    id: "iphone-11",
    group: "iPhone",
    name: "iPhone XR / 11",
    width: 414,
    height: 896,
  },
  {
    id: "iphone-13",
    group: "iPhone",
    name: "iPhone 12 / 13 / 14",
    width: 390,
    height: 844,
  },
  {
    id: "iphone-15",
    group: "iPhone",
    name: "iPhone 14 Pro / 15 / 16",
    width: 393,
    height: 852,
  },
  {
    id: "iphone-max",
    group: "iPhone",
    name: "iPhone Plus / Pro Max · 6.7英寸",
    width: 430,
    height: 932,
  },
  {
    id: "iphone-16-pro",
    group: "iPhone",
    name: "iPhone 16 Pro",
    width: 402,
    height: 874,
  },
  {
    id: "iphone-16-max",
    group: "iPhone",
    name: "iPhone 16 Pro Max",
    width: 440,
    height: 956,
  },
  {
    id: "ipad-mini",
    group: "iPad",
    name: "iPad mini 6 / A17 Pro",
    width: 744,
    height: 1133,
  },
  {
    id: "ipad-classic",
    group: "iPad",
    name: "iPad 9.7英寸",
    width: 768,
    height: 1024,
  },
  {
    id: "ipad-10",
    group: "iPad",
    name: "iPad 10 / Air 11英寸",
    width: 820,
    height: 1180,
  },
  {
    id: "ipad-pro-11",
    group: "iPad",
    name: "iPad Pro 11英寸 · 2018–2022",
    width: 834,
    height: 1194,
  },
  {
    id: "ipad-pro-11-m4",
    group: "iPad",
    name: "iPad Pro 11英寸 · M4",
    width: 834,
    height: 1210,
  },
  {
    id: "ipad-pro-12",
    group: "iPad",
    name: "iPad Pro 12.9 / Air 13英寸",
    width: 1024,
    height: 1366,
  },
  {
    id: "ipad-pro-13",
    group: "iPad",
    name: "iPad Pro 13英寸 · M4",
    width: 1032,
    height: 1376,
  },
];
export function orientedViewport(viewport, orientation = "portrait") {
  const small = Math.min(viewport.width, viewport.height),
    large = Math.max(viewport.width, viewport.height);
  if (
    !Number.isInteger(small) ||
    !Number.isInteger(large) ||
    small < 240 ||
    large > 2048
  )
    throw Error("Invalid device viewport");
  if (!["portrait", "landscape"].includes(orientation))
    throw Error("Unknown orientation");
  return orientation === "landscape"
    ? { width: large, height: small }
    : { width: small, height: large };
}
export function qaPreviewViewports(
  viewports = [
    { width: 390, height: 844 },
    { width: 820, height: 1180 },
  ],
  orientations = ["portrait", "landscape"],
) {
  if (
    !Array.isArray(viewports) ||
    !viewports.length ||
    !Array.isArray(orientations) ||
    !orientations.length
  )
    throw Error("QA requires viewports and orientations");
  const output = [],
    seen = new Set();
  for (const viewport of viewports)
    for (const orientation of orientations) {
      const size = orientedViewport(viewport, orientation),
        id = size.width + "x" + size.height;
      if (!seen.has(id)) {
        seen.add(id);
        output.push({ ...size });
      }
    }
  return output;
}
export function previewHostOverrides(params) {
  const values = {};
  for (const key of ["topBarPx", "bottomBarPx", "frameWidth", "frameHeight"])
    if (params.has(key)) {
      const value = Number(params.get(key));
      if (!Number.isInteger(value) || value < 0 || value > 2048)
        throw Error("Invalid host override " + key);
      values[key] = value;
    }
  return values;
}
