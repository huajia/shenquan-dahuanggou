// The caller constructs the CSP-safe renderer and loads assets first. This
// adapter never starts Application/ticker/RAF and never creates a second canvas.
export function pixiRendererPlugin({ renderer, stage, ownsRenderer = false }) {
  if (!renderer?.render || !stage)
    throw Error("An initialized Pixi renderer and stage are required");
  let closed = false;
  const adapter = {
    canvas: renderer.canvas,
    draw() {
      if (closed) throw Error("Pixi adapter disposed");
      renderer.render({ container: stage });
    },
    resize(width, height, resolution) {
      if (!closed) renderer.resize(width, height, resolution);
    },
  };
  return {
    id: "pixi-renderer",
    apiVersion: 1,
    provides: ["renderer"],
    install(_context, scope) {
      scope.own(() => {
        closed = true;
        if (ownsRenderer) renderer.destroy(true);
      });
    },
    register(registry) {
      registry.provide(this.id, "renderer", adapter);
    },
  };
}
