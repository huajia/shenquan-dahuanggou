import { ResourcePool } from "../../../../src/resource-pool.mjs";
import * as THREE from "three";
import manifest from "../../art/habitat-atlases/manifest.json";
import { BY_ID, TILE, cellAt } from "./model.mjs";
import { groundY } from "./city-world";
import type { TownView } from "@/render/api";
import { groundedSpriteVertex } from "./sprite-shaders";

const COLS = manifest.columns,
  POSES = manifest.poses,
  VIEWS = manifest.views,
  ROWS = manifest.rows;
export const ATLAS_TILE = manifest.tile;
const atlasFiles = import.meta.glob("../../art/habitat-atlases/*.webp", {
  eager: true,
  query: "?url",
  import: "default",
});
const vertex = groundedSpriteVertex;
export const animalFragment = /* glsl */ `
precision highp float;
uniform sampler2D tAtlas;
uniform sampler2D uHabitatGround;
uniform float uHabitatSide;
in vec3 vWorld;
in vec2 vUv;
in float vWater;
in float vHeight;
flat in float vId;
layout(location = 0) out vec4 oColor;
layout(location = 1) out vec4 oId;
void main(){
  vec4 color=texture(tAtlas,vUv);
  if(color.a<0.42)discard;
  if(vWater>1.5&&texture(uHabitatGround,clamp(vWorld.xz/uHabitatSide,vec2(0.0),vec2(1.0))).g<0.8)discard;
  if(vWater>0.5)color.rgb=mix(color.rgb,vec3(0.48,0.72,0.77),0.17);
  oColor=vec4(color.rgb,0.0);
  // The original warm outline is baked with its original animated silhouette.
  // One id per animal surface keeps the town's contour pass from adding internal seams.
  oId=vec4(0.0,0.0,floor(vId/256.0)/255.0,mod(vId,256.0)/255.0);
}`;
type Atlas = { texture: THREE.Texture; box: number[]; tile: number };
export class ZooAnimals {
  closed = false;
  leases = new Map<string, any>();
  pool = new ResourcePool({
    load: async (species: string) => this.loadAtlas(species),
    destroy: (atlas: Atlas) => atlas.texture.dispose(),
  });
  view: TownView;
  group = new THREE.Group();
  atlases = new Map<string, Atlas>();
  layers = new Map<
    string,
    {
      mesh: THREE.Mesh;
      geometry: THREE.InstancedBufferGeometry;
      material: THREE.RawShaderMaterial;
    }
  >();
  pending = new Set<string>();
  queue = Promise.resolve();
  detach: () => void;
  failed = new Set<string>();
  constructor(
    view: TownView,
    private onReady: () => void = () => {},
  ) {
    this.view = view;
    this.group.frustumCulled = false;
    this.detach = view.registerActorLayer(this.group);
  }
  ensure(species: string) {
    if (
      this.atlases.has(species) ||
      this.pending.has(species) ||
      this.failed.has(species)
    )
      return;
    this.pending.add(species);
    this.queue = this.queue.then(async () => {
      try {
        await this.bake(species);
      } catch (error) {
        this.failed.add(species);
        console.error("Animal preparation failed", species, error);
      } finally {
        this.pending.delete(species);
        this.onReady();
      }
    });
  }
  async loadAtlas(species: string) {
    const asset = manifest.species[species];
    if (!asset) throw Error(`Missing original animal atlas: ${species}`);
    const image = new Image();
    image.src = atlasFiles["../../art/habitat-atlases/" + asset.file] as string;
    await image.decode();
    const texture = new THREE.Texture(image);
    texture.colorSpace = THREE.NoColorSpace;
    texture.minFilter = THREE.LinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.generateMipmaps = false;
    texture.needsUpdate = true;
    return { texture, box: asset.box, tile: image.width / COLS };
  }
  async bake(species: string) {
    if (this.closed) return;
    const lease = this.pool.acquire(species);
    this.leases.set(species, lease);
    const atlas = await lease.ready;
    if (this.closed) return;
    this.atlases.set(species, atlas);
    this.createLayer(species);
  }
  createLayer(species: string) {
    const atlas = this.atlases.get(species)!;
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(
        [-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0],
        3,
      ),
    );
    geometry.setAttribute(
      "uv",
      new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1], 2),
    );
    for (const [name, size] of Object.entries({
      aPlace: 3,
      aFrame: 4,
      aBox: 4,
      aFlip: 1,
      aWater: 1,
      aId: 1,
    }))
      geometry.setAttribute(
        name,
        new THREE.InstancedBufferAttribute(
          new Float32Array(6 * size),
          size,
        ).setUsage(THREE.DynamicDrawUsage),
      );
    geometry.instanceCount = 0;
    const material = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: vertex,
      fragmentShader: this.view.actorFragment(animalFragment),
      uniforms: {
        ...this.view.actorDepthUniforms(),
        tAtlas: { value: atlas.texture },
      },
      side: THREE.DoubleSide,
      depthTest: true,
      depthWrite: true,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.frustumCulled = false;
    this.group.add(mesh);
    this.layers.set(species, { mesh, geometry, material });
  }
  frames = new Map<number, any>();
  update(model: any) {
    this.frames.clear();
    const camera = this.view.getCamera(),
      yaw = camera.yaw / 360;
    const buckets = new Map<string, any[]>();
    for (const actor of model.animals) {
      if (actor.sheltered) continue;
      if (!buckets.has(actor.species)) buckets.set(actor.species, []);
      buckets.get(actor.species)!.push(actor);
      this.ensure(actor.species);
    }
    for (const [species, layer] of this.layers) {
      const atlas = this.atlases.get(species)!,
        actors = buckets.get(species) ?? [];
      const attributes = layer.geometry.attributes;
      // Gameplay starts with six per species. Performance fixtures and later
      // larger herds grow the GPU buffers before increasing instanceCount.
      if (
        actors.length >
        (attributes.aPlace as THREE.InstancedBufferAttribute).count
      ) {
        const capacity = 2 ** Math.ceil(Math.log2(actors.length));
        // Release the old buffers/VAO and Three's cached maximum instance count
        // before replacing attributes. Otherwise later herds stay capped at six.
        layer.geometry.dispose();
        for (const [name, size] of Object.entries({
          aPlace: 3,
          aFrame: 4,
          aBox: 4,
          aFlip: 1,
          aWater: 1,
          aId: 1,
        }))
          layer.geometry.setAttribute(
            name,
            new THREE.InstancedBufferAttribute(
              new Float32Array(capacity * size),
              size,
            ).setUsage(THREE.DynamicDrawUsage),
          );
      }
      layer.geometry.instanceCount = actors.length;
      for (let n = 0; n < actors.length; n++) {
        const actor = actors[n];
        const heading = (((actor.heading + yaw) % 1) + 1) % 1,
          mirror = heading > 0.5;
        const direction = Math.min(
          4,
          Math.round((mirror ? 1 - heading : heading) * 8),
        );
        const eating = actor.activity === "eat",
          drinking = actor.activity === "drink",
          resting = ["rest", "sleep"].includes(actor.activity);
        const pose = actor.move ? 1 + (Math.floor(actor.phase * 6) % 6) : 0;
        const slot = (actor.coat * VIEWS + direction) * POSES + pose;
        const u = (slot % COLS) / COLS,
          v = 1 - (Math.floor(slot / COLS) + 1) / ROWS;
        const excited = actor.excitedUntil > model.time;
        const hop =
          excited && actor.move
            ? (BY_ID[species].biome === "water" ? 0.025 : 0.075) *
              Math.max(0, Math.sin(actor.phase * Math.PI * 2))
            : 0;
        const nod =
          eating || drinking ? Math.sin(model.time * 3 + actor.id) * 0.012 : 0;
        const aquatic = !!BY_ID[species].aquatic;
        const y = aquatic
          ? 0.13
          : groundY(model, actor.x, actor.z) + 0.025 + hop + nod;
        (attributes.aPlace as THREE.InstancedBufferAttribute).setXYZ(
          n,
          actor.x,
          y,
          actor.z,
        );
        (attributes.aFrame as THREE.InstancedBufferAttribute).setXYZW(
          n,
          u,
          v,
          1 / COLS,
          1 / ROWS,
        );
        const juvenile = actor.juvenileUntil > model.time ? 0.6 : 1;
        const box = atlas.box.map((v) => v * juvenile);
        if (resting) {
          box[1] *= 0.93;
          box[3] *= 0.93;
        }
        (attributes.aBox as THREE.InstancedBufferAttribute).setXYZW(
          n,
          ...(box as [number, number, number, number]),
        );
        (attributes.aFlip as THREE.InstancedBufferAttribute).setX(
          n,
          mirror ? -1 : 1,
        );
        (attributes.aWater as THREE.InstancedBufferAttribute).setX(
          n,
          model.cells[cellAt(actor.x, actor.z)] === TILE.water
            ? BY_ID[species].aquatic
              ? 2
              : 1
            : 0,
        );
        (attributes.aId as THREE.InstancedBufferAttribute).setX(n, actor.id);
        // Picking already reads the frontmost GPU id. Do not allocate a screen
        // rectangle and project every animal on every frame.
        this.frames.set(actor.id, actor);
      }
      for (const attribute of Object.values(attributes))
        if (attribute instanceof THREE.InstancedBufferAttribute)
          attribute.needsUpdate = true;
    }
  }
  pick(x: number, y: number) {
    const visible = this.view.readActorId(x, y);
    return visible ? (this.frames.get(visible) ?? null) : null;
  }
  dispose() {
    this.closed = true;
    this.detach();
    for (const layer of this.layers.values()) {
      layer.geometry.dispose();
      layer.material.dispose();
    }
    for (const lease of this.leases.values()) lease.release();
    this.pool.dispose();
    this.leases.clear();
    this.atlases.clear();
  }
}
