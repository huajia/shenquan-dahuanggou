import { CueTrack } from "./cue-track.mjs";
const clamp = (v, a, b) => Math.max(0, Math.min(1, (v - a) / (b - a)));
export class PawWatch {
  constructor({ cats, plates, cues, goal } = {}) {
    if (!cats?.length || !plates?.length || !Number.isInteger(goal) || goal < 1)
      throw Error("Invalid paw challenge");
    this.cats = cats.map((c) => ({ ...c }));
    this.plates = plates.map((p) => ({ ...p }));
    this.track = new CueTrack(
      cues.map((c) => ({ ...c, channel: "cat-" + c.cat })),
    );
    this.goal = goal;
    this.stopped = new Set();
    this.caught = 0;
    this.wrong = 0;
    this.outcome = null;
    this.reason = null;
    this.selected = null;
    this.closed = false;
    this.reachMs = 420;
    this.retreatMs = 240;
  }
  get time() {
    return this.track.time;
  }
  cue(cat) {
    return this.track.active("cat-" + cat);
  }
  pose(i) {
    const cat = this.cats[i],
      cue = this.cue(i),
      home = { x: cat.x + 18, y: 64, z: 55 },
      p = { ...home },
      result = {
        cat: i,
        x: cat.x,
        y: 30,
        z: 70,
        paw: p,
        action: cue?.type ?? "idle",
        cue: cue?.id ?? null,
        stopped: false,
        contact: false,
        protected: false,
        plate: null,
      };
    if (!cue) return result;
    const elapsed = this.time - cue.from,
      span = cue.to - cue.from;
    if (this.stopped.has(cue.id)) {
      result.stopped = true;
      result.action = "recoil";
      return result;
    }
    if (cue.type === "leave" || cue.type === "pass") {
      result.x += Math.sin(cue.progress * Math.PI) * (cue.direction ?? 1) * 45;
      result.z += Math.sin(cue.progress * Math.PI) * 80;
      p.x += result.x - cat.x;
      return result;
    }
    if (cue.type === "wipe") {
      p.x = cat.x + 10 + Math.sin(cue.progress * Math.PI * 4) * 8;
      p.y = 99;
      p.z = 67;
      return result;
    }
    const plate = this.plates.find((p) => p.id === cue.plate);
    if (!plate) return result;
    let reach =
      clamp(elapsed, 0, this.reachMs) *
      (1 - clamp(elapsed, span - this.retreatMs, span));
    p.x = home.x + (plate.x - home.x) * reach;
    p.y = home.y + (plate.y - home.y) * reach;
    p.z = home.z + (plate.z - home.z) * reach;
    const distance = Math.hypot(p.x - plate.x, p.y - plate.y, p.z - plate.z);
    result.contact = distance <= plate.radius + 6;
    result.protected = !!plate.protected;
    result.plate = plate.id;
    return result;
  }
  choose(i) {
    if (this.closed || this.outcome !== null || !this.cats[i]) return false;
    const p = this.pose(i);
    if (p.stopped) return false;
    this.selected = i;
    if (!p.contact || !p.protected) {
      this.wrong++;
      this.finish(false, p.contact ? "allowed-meal" : "innocent-cat");
      return true;
    }
    const cue = this.cue(i);
    if (!this.track.consume(cue.id)) return false;
    this.stopped.add(cue.id);
    this.caught++;
    if (this.caught >= this.goal) this.finish(true, "all-stopped");
    return true;
  }
  step(ms) {
    if (this.closed || this.outcome !== null || !Number.isFinite(ms) || ms <= 0)
      return;
    this.track.advance(ms);
    for (const cue of this.track.cues) {
      const plate = this.plates.find((p) => p.id === cue.plate);
      if (
        plate?.protected &&
        !this.stopped.has(cue.id) &&
        this.time >= cue.to - this.retreatMs
      ) {
        this.selected = cue.cat;
        this.finish(false, "stolen");
        return;
      }
    }
  }
  finish(win, reason) {
    if (this.closed || this.outcome !== null) return;
    this.outcome = !!win;
    this.reason = reason;
  }
  snapshot() {
    return {
      time: this.time,
      goal: this.goal,
      caught: this.caught,
      wrong: this.wrong,
      selected: this.selected,
      stopped: [...this.stopped],
      cats: this.cats.map((c, i) => ({
        ...c,
        ...this.pose(i),
        paw: { ...this.pose(i).paw },
      })),
      plates: this.plates.map((p) => ({ ...p })),
      outcome: this.outcome,
      reason: this.reason,
      closed: this.closed,
    };
  }
  dispose() {
    this.closed = true;
    this.track.dispose();
  }
}
