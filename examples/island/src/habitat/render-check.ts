import * as THREE from "three";
import {
  groundedSpriteVertex,
  spriteGeometryAttributes,
} from "./sprite-shaders";
import { animalFragment } from "./animals";
import { packOutputs } from "@/render/packed";

const canvas = document.getElementById("check") as HTMLCanvasElement;
const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: false,
  preserveDrawingBuffer: true,
});
renderer.setSize(128, 128, false);
const result = document.getElementById("result")!;
const camera = new THREE.OrthographicCamera(-1.5, 1.5, 1.5, -1.5, 70, 330);
camera.matrixAutoUpdate = false;
const scene = new THREE.Scene(),
  geometry = new THREE.InstancedBufferGeometry();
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
for (const [name, size] of Object.entries(spriteGeometryAttributes()))
  geometry.setAttribute(
    name,
    new THREE.InstancedBufferAttribute(new Float32Array(size), size),
  );
(geometry.attributes.aPlace as THREE.InstancedBufferAttribute).setXYZ(
  0,
  0,
  0,
  0,
);
(geometry.attributes.aFrame as THREE.InstancedBufferAttribute).setXYZW(
  0,
  0,
  0,
  1,
  1,
);
(geometry.attributes.aBox as THREE.InstancedBufferAttribute).setXYZW(
  0,
  -0.5,
  0,
  1,
  1,
);
(geometry.attributes.aFlip as THREE.InstancedBufferAttribute).setX(0, 1);
(geometry.attributes.aId as THREE.InstancedBufferAttribute).setX(0, 7);
geometry.instanceCount = 1;
const data = new Uint8Array(32 * 32 * 4).fill(255),
  texture = new THREE.DataTexture(data, 32, 32);
texture.magFilter = texture.minFilter = THREE.NearestFilter;
texture.needsUpdate = true;
const origin = { value: new THREE.Vector3() },
  axis = { value: new THREE.Vector3() };
const occluderFragment = `precision highp float;
layout(location = 0) out vec4 oColor;
layout(location = 1) out vec4 oId;
void main(){oColor=vec4(.3,.6,.2,0.0);oId=vec4(.5,.8,1.0/255.0,1.0/255.0);}`;
const occluderVertex = `precision highp float;in vec3 position;uniform mat4 projectionMatrix;uniform mat4 modelViewMatrix;void main(){gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}`;
const actor = new THREE.Mesh(geometry);
actor.frustumCulled = false;
scene.add(actor);
const patch = new THREE.Mesh(new THREE.PlaneGeometry(0.24, 0.24));
scene.add(patch);

function run() {
  result.textContent = "正在检查…";
  const rows: any[] = [],
    baseline: any[] = [];
  for (const packed of [false, true]) {
    const target = new THREE.WebGLRenderTarget(
      128,
      128,
      packed
        ? {
            type: THREE.UnsignedShortType,
            format: THREE.RGBAIntegerFormat,
            internalFormat: "RGBA16UI",
            minFilter: THREE.NearestFilter,
            magFilter: THREE.NearestFilter,
          }
        : {
            count: 2,
            minFilter: THREE.NearestFilter,
            magFilter: THREE.NearestFilter,
          },
    );
    const transform = (s: string) => (packed ? packOutputs(s) : s);
    const occluder = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: occluderVertex,
      fragmentShader: transform(occluderFragment),
      side: THREE.DoubleSide,
    });
    patch.material = occluder;
    for (const legacy of [true, false]) {
      const material = new THREE.RawShaderMaterial({
        glslVersion: THREE.GLSL3,
        vertexShader: legacy
          ? groundedSpriteVertex.replace(
              "vec3 solid=world+back*relief;",
              "vec3 solid=world;",
            )
          : groundedSpriteVertex,
        fragmentShader: transform(animalFragment),
        uniforms: {
          tAtlas: { value: texture },
          uZOrigin: origin,
          uZAxis: axis,
        },
        side: THREE.DoubleSide,
      });
      actor.material = material;
      for (const pitch of [20, 40, 55, 75])
        for (const yaw of [0, 90, 210, 315]) {
          const p = (pitch * Math.PI) / 180,
            y = (yaw * Math.PI) / 180,
            sp = Math.sin(p),
            cp = Math.cos(p),
            sy = Math.sin(y),
            cy = Math.cos(y);
          const right = new THREE.Vector3(cy, 0, -sy),
            up = new THREE.Vector3(-sp * sy, cp, -sp * cy),
            back = new THREE.Vector3(cp * sy, sp, cp * cy),
            eye = back.clone().multiplyScalar(200);
          axis.value.copy(back).multiplyScalar(-2 / 260);
          camera.matrix.set(
            right.x,
            up.x,
            back.x,
            eye.x,
            right.y,
            up.y,
            back.y,
            eye.y,
            right.z,
            up.z,
            back.z,
            eye.z,
            0,
            0,
            0,
            1,
          );
          camera.matrixWorldNeedsUpdate = true;
          camera.updateMatrixWorld(true);
          const screen = 0.45,
            relief = screen * Math.min(1.43, sp / Math.max(0.2, cp));
          for (const base of [
            new THREE.Vector3(),
            new THREE.Vector3(43.5, 6.4, 38.5),
          ]) {
            origin.value.copy(base);
            (
              geometry.attributes.aPlace as THREE.InstancedBufferAttribute
            ).setXYZ(0, base.x, base.y, base.z);
            geometry.attributes.aPlace.needsUpdate = true;
            camera.matrix.set(
              right.x,
              up.x,
              back.x,
              eye.x + base.x,
              right.y,
              up.y,
              back.y,
              eye.y + base.y,
              right.z,
              up.z,
              back.z,
              eye.z + base.z,
              0,
              0,
              0,
              1,
            );
            camera.matrixWorldNeedsUpdate = true;
            camera.updateMatrixWorld(true);
            for (const kind of ["rear-grass", "front-trunk", "alpha-gap"]) {
              data.fill(255);
              if (kind === "alpha-gap")
                for (let yy = 9; yy < 21; yy++)
                  for (let xx = 9; xx < 23; xx++)
                    data[(yy * 32 + xx) * 4 + 3] = 0;
              texture.needsUpdate = true;
              if (kind === "rear-grass") {
                const distance = (cp * 0.42 - screen) / sp;
                patch.position.set(sy * distance, 0.42, cy * distance);
              } else
                patch.position
                  .copy(up)
                  .multiplyScalar(screen)
                  .addScaledVector(
                    back,
                    kind === "front-trunk" ? relief + 0.18 : -0.5,
                  );
              patch.position.add(base);
              patch.quaternion.setFromRotationMatrix(camera.matrix);
              renderer.setRenderTarget(target);
              renderer.clear();
              renderer.render(scene, camera);
              const py = Math.floor((screen / 3 + 0.5) * 128),
                pixel = packed ? new Uint16Array(4) : new Uint8Array(4);
              renderer.readRenderTargetPixels(
                target,
                64,
                py,
                1,
                1,
                pixel,
                undefined,
                packed ? 0 : 1,
              );
              const bytes = [...pixel].map((v) => (packed ? v & 255 : v)),
                id =
                  bytes[0] === 0 && bytes[1] === 0
                    ? bytes[2] * 256 + bytes[3]
                    : 0;
              const expected = kind === "rear-grass" ? 7 : 0,
                record = {
                  path: packed ? "packed" : "MRT",
                  pitch,
                  yaw,
                  base: base.toArray(),
                  kind,
                  expected,
                  id,
                  pass: id === expected,
                };
              (legacy ? baseline : rows).push(record);
            }
          }
        }
      if (!legacy) {
        renderer.setRenderTarget(null);
        renderer.clear();
        renderer.render(scene, camera);
      }
      material.dispose();
    }
    renderer.setRenderTarget(null);
    target.dispose();
    occluder.dispose();
  }
  const failed = rows.filter((r) => !r.pass),
    caught = baseline.filter((r) => !r.pass).length;
  result.textContent = JSON.stringify(
    {
      status: failed.length === 0 && caught > 0 ? "passed" : "failed",
      checks: rows.length,
      passed: rows.length - failed.length,
      baselineRegressionsCaught: caught,
      failed,
    },
    null,
    2,
  );
}
document.getElementById("run")!.onclick = run;
requestAnimationFrame(run);
