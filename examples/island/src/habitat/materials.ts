import url from "../../art/habitat-materials/natural-v2/gpt26-runtime/runtime-materials.webp?url";
import manifest from "../../art/habitat-materials/natural-v2/gpt26-runtime/runtime-manifest.json";
import type { TownView } from "@/render/api";

export async function loadHabitatMaterials(view: TownView) {
  const image = new Image();
  image.src = url;
  await image.decode();
  const size = manifest.tile,
    count = manifest.count;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  const pixels = new Uint8Array(size * size * 4 * count);
  for (let i = 0; i < count; i++) {
    ctx.clearRect(0, 0, size, size);
    ctx.drawImage(
      image,
      (i % manifest.columns) * size,
      Math.floor(i / manifest.columns) * size,
      size,
      size,
      0,
      0,
      size,
      size,
    );
    pixels.set(ctx.getImageData(0, 0, size, size).data, i * size * size * 4);
  }
  // Each layer owns its mip chain. No filtering can leak into a neighbour tile.
  view.setHabitatMaterialAtlas(pixels, size, count);
}
