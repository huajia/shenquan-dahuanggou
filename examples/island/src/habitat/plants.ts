import * as THREE from "three";
import { plantStrip } from "./plant-rig.mjs";
import url from "../../art/habitat-plants/vector-plants.webp?url";
import manifest from "../../art/habitat-plants/manifest.json";
import {
  groundedSpriteVertex,
  spriteGeometryAttributes,
} from "./sprite-shaders";
import { floraLayout, climatePlant } from "./plant-layout.mjs";
import { natureHash, plantStage } from "./ecology.mjs";
import { groundY } from "./city-world";
import type { TownView } from "@/render/api";

const plantVertex = groundedSpriteVertex
  .replace(
    "uniform vec3 uZOrigin;",
    "uniform float uPlantTime;\nuniform float uPlantWind;\nuniform vec3 uZOrigin;",
  )
  .replace(
    "vec3 world=aPlace+right*x+up*y;",
    "float h=max(0.0,y)/max(0.01,aBox.w);float ph=uPlantTime*(1.0+mod(aId,7.0)*0.04)+aId*1.37;float bend=(pow(max(0.0,h-0.28),2.0)*0.65+pow(max(0.0,h-0.67),2.0)*0.35)*sin(ph)*uPlantWind*aBox.w;vec3 world=aPlace+right*(x+bend)+up*y;",
  );
const fragment = /* glsl */ `
precision highp float;
uniform sampler2D tAtlas;
in vec2 vUv;
flat in float vId;
in float vWater;
in float vHeight;
layout(location = 0) out vec4 oColor;
layout(location = 1) out vec4 oId;
void main(){
 vec4 c=texture(tAtlas,vUv);if(c.a<0.42)discard;
 float luminance=dot(c.rgb,vec3(0.299,0.587,0.114));
 c.rgb=mix(vec3(luminance),c.rgb,0.86);
 c.rgb=mix(vec3(0.62,0.65,0.51),c.rgb,0.94);
 float snow=max(0.0,vWater),heat=max(0.0,-vWater);
 float leaf=step(c.r*1.03,c.g)*smoothstep(0.15,0.7,vHeight);
 c.rgb=mix(c.rgb,vec3(0.89,0.94,0.89),snow*leaf*0.72);
 c.rgb=mix(c.rgb,vec3(0.56,0.46,0.24),heat*0.45);
 oColor=vec4(c.rgb,0.0);
 // Scenery tag, distinct from animals' (0,0) picker tag.
 oId=vec4(0.5,0.8,floor(vId/256.0)/255.0,mod(vId,256.0)/255.0);
}`;

export class ClimatePlants {
  geometry = new THREE.InstancedBufferGeometry();
  mesh!: THREE.Mesh;
  texture!: THREE.Texture;
  descriptors: any[] = [];
  lastModel: any = null;
  lastRevision = -1;
  lastEdits = -1;
  growing = new Map<number, { height: number; shown: number }>();
  detach: () => void = () => {};
  reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  constructor(private view: TownView) {}
  async load() {
    const image = new Image();
    image.src = url;
    await image.decode();
    this.texture = new THREE.Texture(image);
    this.texture.colorSpace = THREE.NoColorSpace;
    this.texture.minFilter = THREE.LinearMipmapLinearFilter;
    this.texture.magFilter = THREE.LinearFilter;
    this.texture.generateMipmaps = true;
    this.texture.needsUpdate = true;
    const g = this.geometry;
    const strip = plantStrip();
    g.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(strip.position, 3),
    );
    g.setAttribute("uv", new THREE.Float32BufferAttribute(strip.uv, 2));
    for (const [name, size] of Object.entries(spriteGeometryAttributes()))
      g.setAttribute(
        name,
        new THREE.InstancedBufferAttribute(
          new Float32Array(352 * size),
          size,
        ).setUsage(THREE.DynamicDrawUsage),
      );
    g.instanceCount = 0;
    const material = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: plantVertex,
      fragmentShader: this.view.actorFragment(fragment),
      uniforms: {
        ...this.view.actorDepthUniforms(),
        uPlantTime: { value: 0 },
        uPlantWind: { value: 0 },
        tAtlas: { value: this.texture },
      },
      side: THREE.DoubleSide,
      depthTest: true,
      depthWrite: true,
    });
    this.mesh = new THREE.Mesh(g, material);
    this.mesh.frustumCulled = false;
    this.detach = this.view.registerActorLayer(this.mesh);
  }
  update(model: any, dt: number) {
    if (!this.mesh) return;
    const uniforms = (this.mesh.material as THREE.RawShaderMaterial).uniforms;
    uniforms.uPlantTime.value = model.time;
    uniforms.uPlantWind.value = this.reduced
      ? 0
      : 0.1 + (model.environment?.rain ?? 0) * 0.09;
    if (
      this.lastModel !== model ||
      this.lastRevision !== model.ecology.revision ||
      this.lastEdits !== model.edits
    ) {
      this.lastModel = model;
      this.lastRevision = model.ecology.revision;
      this.lastEdits = model.edits;
      const side = Math.sqrt(model.cells.length),
        e = model.ecology,
        layout = floraLayout(model),
        tree = layout.trees;
      this.descriptors = tree.map((i) => ({
        i,
        tree: true,
        x: (i % side) + 0.5,
        z: Math.floor(i / side) + 0.5,
        ...climatePlant(model, i, true),
      }));
      this.descriptors.push(
        ...layout.accents.map((p) => ({
          ...p,
          ...climatePlant(model, p.i, false),
        })),
      );
      const keys = new Set(
        this.descriptors.map((p) => p.i * 2 + Number(p.tree)),
      );
      for (const key of this.growing.keys())
        if (!keys.has(key)) this.growing.delete(key);
      for (const p of this.descriptors) {
        const asset = manifest.plants[p.type],
          stage = p.tree
            ? [0.2, 0.35, 0.55, 0.78, 1][plantStage(e.age[p.i])]
            : 1;
        p.height =
          asset.height *
          stage *
          (0.9 + (natureHash(p.i, model.seed) % 100) / 500);
        p.y = groundY(model, p.x, p.z) + 0.025;
        const key = p.i * 2 + Number(p.tree),
          old = this.growing.get(key);
        if (old) old.height = p.height;
        else
          this.growing.set(key, {
            height: p.height,
            shown: this.reduced ? p.height : p.height * 0.6,
          });
      }
      const garden = document.getElementById("garden");
      if (garden) {
        garden.dataset.flora = String(this.descriptors.length);
        garden.dataset.floraBands = [
          ...new Set(this.descriptors.map((p) => p.band)),
        ]
          .sort()
          .join(",");
      }
    }
    const a = this.geometry.attributes,
      e = model.ecology;
    this.geometry.instanceCount = this.descriptors.length;
    for (let n = 0; n < this.descriptors.length; n++) {
      const p = this.descriptors[n],
        asset = manifest.plants[p.type],
        g = this.growing.get(p.i * 2 + Number(p.tree))!;
      g.shown = this.reduced
        ? g.height
        : g.shown + (g.height - g.shown) * (1 - Math.exp(-Math.max(0, dt) * 7));
      const box = asset.box.map((v) => v * g.shown);
      (a.aPlace as THREE.InstancedBufferAttribute).setXYZ(n, p.x, p.y, p.z);
      (a.aFrame as THREE.InstancedBufferAttribute).setXYZW(
        n,
        (p.type % manifest.columns) / manifest.columns,
        1 - (Math.floor(p.type / manifest.columns) + 1) / manifest.rows,
        1 / manifest.columns,
        1 / manifest.rows,
      );
      (a.aBox as THREE.InstancedBufferAttribute).setXYZW(
        n,
        ...(box as [number, number, number, number]),
      );
      (a.aFlip as THREE.InstancedBufferAttribute).setX(n, 1);
      (a.aWater as THREE.InstancedBufferAttribute).setX(
        n,
        e.snow[p.i] > 0.1 ? e.snow[p.i] : -(model.climate?.heat[p.i] ?? 0),
      );
      (a.aId as THREE.InstancedBufferAttribute).setX(
        n,
        46000 + p.i * 2 + Number(p.tree),
      );
    }
    for (const value of Object.values(a))
      if (value instanceof THREE.InstancedBufferAttribute)
        value.needsUpdate = true;
  }
  dispose() {
    this.detach();
    this.geometry.dispose();
    (this.mesh?.material as THREE.Material)?.dispose();
    this.texture?.dispose();
  }
}
