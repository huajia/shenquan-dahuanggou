// Owns a finished raster. A bitmap snapshot avoids PNG encoding and base64 copies.
// Keep the original canvas drawable until the asynchronous snapshot is ready.
export function createRasterImage(
  canvas,
  { changed = () => {}, createBitmap = globalThis.createImageBitmap } = {},
) {
  const pose = {
    image: canvas,
    pending: false,
    native: false,
    disposed: false,
    dispose,
  };
  function dispose() {
    if (pose.disposed) return;
    pose.disposed = true;
    pose.pending = false;
    if (pose.native) pose.image.close();
    canvas.width = canvas.height = 1;
  }
  if (typeof createBitmap !== "function") return pose;
  pose.pending = true;
  Promise.resolve()
    .then(() => (pose.disposed ? null : createBitmap(canvas)))
    .then(
      (image) => {
        pose.pending = false;
        if (!image) return;
        if (pose.disposed) {
          image.close();
          return;
        }
        pose.image = image;
        pose.native = true;
        canvas.width = canvas.height = 1;
        changed();
      },
      () => {
        pose.pending = false;
      },
    );
  return pose;
}
