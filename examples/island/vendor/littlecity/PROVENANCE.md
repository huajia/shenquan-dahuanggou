# Little City integration

Source: https://github.com/yaoderek/littlecity.io (main archive downloaded 2026-11-28).
Copyright (c) 2026 Derek Yao and contributors. See LICENSE.

The original source is retained under src/. The zoo uses its island generator,
terrain meshing, structure/plant generators, orthographic camera, geometry pools,
hand-drawn shaders, and daylight/wind signals. It does not load the upstream app,
analytics, advertisements, city builder interface, or online services.

Local adaptations:
- Discovery paths are rebased by habitat.vite.config.mjs.
- TownView.registerActorLayer and actorFragment allow the existing zoo's animated
  animal drawings into the same color, ink, and depth pass, including the Windows
  packed render target. The animal layer is excluded from the terrain shadow pass.
- TownView.readActorId reads the visible animal id from the same depth-tested
  target, so terrain, trees and buildings block clicks on hidden animals.
- Animal sheets are baked at development time from the original zoo rigs,
  intermediate headings, walking/swimming poses and six coats. Player sessions
  only decode a species' atlas when it arrives.

Zoo gameplay, habitat simulation, save format, interface, and animal integration
live separately in src/habitat/.

Natural ecology adaptation (2026-11-28):
- The zoo overrides tree generation and adds chunked undergrowth/slope layers
  under src/habitat/nature.ts. City buildings and urban dressing are omitted.
- TownView.setHabitatClimate accepts a small optional RGBA field for local
  snow, heat, soil moisture and ice. Surface shaders apply it after global
  weather. While enabled, local ecology owns settled snow/ice; falling weather
  and the town's time-of-day grade remain available. Disabled by default.
- Natural ground sampling, climate rules, growth stages and persistence live
  outside this vendor folder. The original MIT license is preserved.

Generated zoo materials and rooted sprites (2026-11-28):
- Optional setHabitatMaterialAtlas provides a 49-layer texture array with
  independent repeat/mipmaps; setHabitatClimate optionally accepts the small
  forest/water/root/elevation/temperature field. Both remain off for ordinary
  upstream worlds. Local ice is applied to horizontal water as well as sides.
- actorDepthUniforms shares the target-relative orthographic depth origin/axis
  with the zoo's rooted cutout shader. Animal and climate plant layers use the
  same color/id/depth targets and remain excluded from the grounding-map pass.
- Asset generation, cutting, roots, collision avoidance and climate selection
  stay in the zoo adapter and tools. Source sheets/prompts and safe generation
  metadata are retained under art/; provider credentials never enter the game.
