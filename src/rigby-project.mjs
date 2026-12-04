import { unzip } from "../vendor/rigby2d-0.5.0/editor/zip.js";

export function readRigbyProject(bytes) {
  const file = unzip(bytes).get("project.json");
  if (!file) throw Error("Rigby 工程缺少 project.json");
  return JSON.parse(new TextDecoder().decode(file));
}

export function readRigbyArtwork(bytes) {
  const files = unzip(bytes),
    project = files.get("project.json"),
    curves = files.get("vector-art.json");
  if (!project) throw Error("Rigby 工程缺少 project.json");
  const decode = (data) => JSON.parse(new TextDecoder().decode(data));
  return { snapshot: decode(project), vectors: curves ? decode(curves) : null };
}
