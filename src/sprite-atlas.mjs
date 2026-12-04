// Metadata is loaded by the project's resource pipeline; images must already be decoded.
export class SpriteAtlas {
  constructor(
    manifest,
    images,
    { maxTextureBytes = 32 * 1024 * 1024, maxSide = 4096 } = {},
  ) {
    if (
      manifest?.schema !== 1 ||
      !Array.isArray(manifest.pages) ||
      !manifest.pages.length ||
      manifest.pages.length > 32 ||
      !manifest.frames ||
      typeof manifest.frames !== "object" ||
      Array.isArray(manifest.frames) ||
      !Object.keys(manifest.frames).length ||
      Object.keys(manifest.frames).length > 4096 ||
      !Array.isArray(images) ||
      images.length !== manifest.pages.length
    )
      throw Error("Invalid atlas manifest/pages");
    if (
      !Number.isFinite(maxTextureBytes) ||
      maxTextureBytes < 4 ||
      !Number.isInteger(maxSide) ||
      maxSide < 1
    )
      throw Error("Invalid atlas budget");
    let bytes = 0;
    this.frames = new Map();
    this.closed = false;
    for (const [i, p] of manifest.pages.entries()) {
      const image = images[i],
        width = image?.naturalWidth ?? image?.width,
        height = image?.naturalHeight ?? image?.height;
      if (
        !p ||
        ![p.width, p.height].every(
          (v) => Number.isInteger(v) && v > 0 && v <= maxSide,
        ) ||
        width !== p.width ||
        height !== p.height ||
        image?.complete === false
      )
        throw Error("Atlas page not decoded or size mismatch");
      bytes += p.width * p.height * 4;
    }
    if (bytes > maxTextureBytes)
      throw Error("Atlas exceeds decoded memory budget");
    for (const [id, f] of Object.entries(manifest.frames)) {
      const p = manifest.pages[f?.page];
      if (
        !id ||
        !p ||
        !Number.isInteger(f.page) ||
        ![f.x, f.y, f.width, f.height].every(Number.isInteger) ||
        f.x < 0 ||
        f.y < 0 ||
        f.width < 1 ||
        f.height < 1 ||
        f.x + f.width > p.width ||
        f.y + f.height > p.height
      )
        throw Error("Invalid atlas frame: " + id);
      this.frames.set(
        id,
        Object.freeze({
          image: images[f.page],
          uv: Object.freeze([
            f.x / p.width,
            f.y / p.height,
            (f.x + f.width) / p.width,
            (f.y + f.height) / p.height,
          ]),
          rect: Object.freeze([f.x, f.y, f.width, f.height]),
          width: f.width,
          height: f.height,
        }),
      );
    }
    this.bytes = bytes;
  }
  frame(id) {
    if (this.closed) throw Error("Atlas is disposed");
    const frame = this.frames.get(id);
    if (!frame) throw Error("Unknown atlas frame: " + id);
    return frame;
  }
  // Releasing renderer textures is explicit: a page can also be owned by another scene.
  dispose() {
    this.closed = true;
    this.frames.clear();
    this.bytes = 0;
  }
}
export function drawAtlasFrame(
  ctx,
  frame,
  x,
  y,
  width = frame?.width,
  height = frame?.height,
) {
  if (
    !frame?.image ||
    !Array.isArray(frame.rect) ||
    ![x, y, width, height].every(Number.isFinite) ||
    width <= 0 ||
    height <= 0
  )
    throw Error("Invalid atlas draw");
  ctx.drawImage(frame.image, ...frame.rect, x, y, width, height);
}
