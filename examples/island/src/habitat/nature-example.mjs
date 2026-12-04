import { createModel, analyse, advance, SIDE, TOTAL, TILE } from "./model.mjs";
import { ensureEcology, climateFields, natureHash } from "./ecology.mjs";
export function createNatureExample() {
  const model = createModel(37, { height: new Uint8Array(TOTAL).fill(1) }),
    e = ensureEcology(model);
  for (let z = 0; z < SIDE; z++)
    for (let x = 0; x < SIDE; x++) {
      const i = z * SIDE + x,
        land = Math.hypot((x - 23.5) / 20, (z - 23.5) / 19) < 1;
      model.cells[i] = land ? TILE.grass : TILE.sea;
      model.heights[i] = land ? 1 : 0;
      if (!land) continue;
      if ((x < 25 && z < 32 && z > 11) || (x > 32 && z > 20 && z < 34))
        model.cells[i] = TILE.forest;
      if (Math.hypot((x - 28) / 5, (z - 29) / 6) < 1) {
        model.cells[i] = TILE.water;
        model.heights[i] = 0;
      }
      const mountain = Math.max(
        1,
        8 - Math.floor(Math.hypot((x - 17) / 1.3, z - 17) * 1.25),
      );
      if (mountain > 1) {
        model.heights[i] = mountain;
        if (mountain > 4) model.cells[i] = TILE.rock;
        if (mountain >= 6) e.snow[i] = 0.85;
      }
      const volcano = Math.max(
        1,
        7 - Math.floor(Math.hypot(x - 32, z - 15) * 1.65),
      );
      if (volcano > 1) {
        model.heights[i] = volcano;
        model.cells[i] = TILE.rock;
      }
      if (x === 32 && z === 15) e.vents[i] = 1;
      const outcrop = Math.hypot((x - 15) / 3, (z - 35) / 2.6);
      if (outcrop < 1) {
        model.cells[i] = TILE.rock;
        model.heights[i] = Math.max(1, 3 - Math.floor(outcrop * 2));
      }
    }
  model.edits++;
  analyse(model);
  climateFields(model);
  model.animals = model.animals.filter(
    (a) => model.cells[Math.floor(a.z) * SIDE + Math.floor(a.x)] === TILE.grass,
  );
  analyse(model);
  for (let t = 0; t < 140; t += 0.1) advance(model, 0.1);
  for (let i = 0; i < TOTAL; i++)
    if (model.cells[i] === TILE.forest)
      e.age[i] = [4, 30, 70, 135, 230][natureHash(i, model.seed) % 5];
  e.settings.humidity = 0.72;
  e.settings.temperature = 14;
  model.events = [];
  e.revision++;
  climateFields(model);
  return model;
}
