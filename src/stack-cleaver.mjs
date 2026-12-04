import { CueTrack } from "./cue-track.mjs";
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const cleaverCycle = Object.freeze(
  [
    { id: "strike", from: 100, to: 220 },
    { id: "fall", from: 300, to: 480 },
  ].map(Object.freeze),
);
const overlaps = (a, b) =>
  ["x", "y", "z"].every(
    (axis, i) =>
      Math.abs(a[axis] - b[axis]) <
      ([a.w, a.h, a.d][i] + [b.w, b.h, b.d][i]) / 2,
  );
// Geometry is shared with drawing. There is no authored safe-side table.
export class StackCleaver {
  constructor({ rows, rowHeight = 76, trunkWidth = 36, playerX = 83 } = {}) {
    if (
      !Array.isArray(rows) ||
      !rows.length ||
      rows.length > 12 ||
      ![rowHeight, trunkWidth, playerX].every(
        (v) => Number.isFinite(v) && v > 0,
      )
    )
      throw Error("Invalid stack");
    this.rowHeight = rowHeight;
    this.trunkWidth = trunkWidth;
    this.playerX = playerX;
    this.rows = Object.freeze(
      rows.map((r, i) =>
        Object.freeze({
          id: r.id ?? String(i),
          arms: Object.freeze(
            r.arms.map((a) => {
              if (
                ![-1, 1].includes(a.side) ||
                !Number.isFinite(a.length) ||
                a.length <= 0 ||
                !Number.isFinite(a.y) ||
                a.y < 6 ||
                a.y > rowHeight - 6
              )
                throw Error("Invalid arm");
              return Object.freeze({ ...a });
            }),
          ),
        }),
      ),
    );
    this.time = 0;
    this.cleared = 0;
    this.queue = [];
    this.active = null;
    this.lastHit = null;
    this.history = [];
    this.outcome = null;
    this.reason = null;
    this.closed = false;
    this.accepted = 0;
  }
  shapes(row, base = 0) {
    return [
      {
        id: row.id,
        kind: "trunk",
        x: 0,
        y: base + this.rowHeight / 2,
        z: 0,
        w: this.trunkWidth,
        h: this.rowHeight - 1,
        d: 36,
      },
      ...row.arms.map((a, i) => ({
        id: row.id + "-arm-" + i,
        kind: "arm",
        side: a.side,
        x: a.side * (this.trunkWidth / 2 + a.length / 2),
        y: base + a.y,
        z: 0,
        w: a.length,
        h: 12,
        d: 22,
      })),
    ];
  }
  playerBox(side) {
    return { x: side * this.playerX, y: 43, z: -8, w: 40, h: 74, d: 32 };
  }
  contact(side) {
    const player = this.playerBox(side);
    return this.shapes(this.rows[this.cleared]).filter(
      (b) => b.kind === "arm" && overlaps(b, player),
    );
  }
  punch(side) {
    if (this.closed || this.outcome !== null || ![-1, 1].includes(side))
      return false;
    const pending = this.active && !this.active.hit ? 1 : 0;
    if (this.cleared + pending + this.queue.length >= this.rows.length)
      return false;
    this.queue.push(side);
    this.accepted++;
    if (!this.active) this.begin();
    return true;
  }
  begin() {
    if (!this.queue.length || this.outcome !== null) return;
    this.active = {
      side: this.queue.shift(),
      row: this.cleared,
      hit: false,
      track: new CueTrack(cleaverCycle),
    };
  }
  step(ms) {
    if (this.closed || this.outcome !== null || !Number.isFinite(ms) || ms <= 0)
      return;
    let left = Math.min(100, ms);
    while (left > 1e-8 && this.outcome === null) {
      if (!this.active) {
        this.time += left;
        break;
      }
      const a = this.active,
        strike = a.track.cues[0],
        end = a.track.cues.at(-1).to,
        dt = Math.min(left, end - a.track.time),
        before = a.track.time;
      a.track.advance(dt);
      left -= dt;
      this.time += dt;
      if (!a.hit && before < strike.from && a.track.time >= strike.from) {
        a.hit = true;
        const blocks = this.contact(a.side),
          hit = {
            row: this.cleared,
            id: this.rows[this.cleared].id,
            side: a.side,
            blocked: blocks.length > 0,
            blocks: blocks.map((b) => ({ ...b })),
            time: this.time - (a.track.time - strike.from),
          };
        this.lastHit = hit;
        this.history.push(hit);
        if (hit.blocked) {
          this.queue.length = 0;
          this.outcome = false;
          this.reason = "bar-contact";
          break;
        }
        this.cleared++;
      }
      if (a.track.time >= end - 1e-8) {
        a.track.dispose();
        this.active = null;
        if (this.cleared === this.rows.length) {
          this.outcome = true;
          this.reason = "stack-cleared";
        } else this.begin();
      }
    }
  }
  pose() {
    const a = this.active;
    if (!a) return { x: 0, y: 0, z: -105, punch: 0, offset: 0 };
    const t = a.track.time,
      strike = a.track.cues[0],
      fall = a.track.cues[1],
      move =
        t < strike.from
          ? clamp(t / strike.from, 0, 1)
          : t < strike.to
            ? 1
            : 1 - clamp((t - strike.to) / (fall.from - strike.to), 0, 1),
      drop = clamp((t - fall.from) / (fall.to - fall.from), 0, 1);
    return {
      x: a.side * this.playerX * move,
      y: 0,
      z: -105 + 97 * move,
      punch: t >= strike.from && t < strike.to ? 1 : 0,
      offset:
        a.hit && !this.lastHit?.blocked
          ? this.rowHeight * (1 - drop * drop * (3 - 2 * drop))
          : 0,
    };
  }
  snapshot() {
    return {
      time: this.time,
      cleared: this.cleared,
      goal: this.rows.length,
      wrong: this.history.filter((h) => h.blocked).length,
      accepted: this.accepted,
      queue: [...this.queue],
      active: this.active
        ? {
            side: this.active.side,
            row: this.active.row,
            hit: this.active.hit,
            time: this.active.track.time,
            cue: this.active.track.active()?.id ?? null,
          }
        : null,
      pose: this.pose(),
      rows: this.rows.map((r) => ({
        id: r.id,
        arms: r.arms.map((a) => ({ ...a })),
      })),
      history: this.history.map((h) => ({
        ...h,
        blocks: h.blocks.map((b) => ({ ...b })),
      })),
      lastHit: this.lastHit
        ? {
            ...this.lastHit,
            blocks: this.lastHit.blocks.map((b) => ({ ...b })),
          }
        : null,
      outcome: this.outcome,
      reason: this.reason,
      closed: this.closed,
    };
  }
  expire() {
    if (this.closed || this.outcome !== null) return;
    this.outcome = false;
    this.reason = "timeout";
    this.queue.length = 0;
    this.active?.track.dispose();
  }
  dispose() {
    if (this.closed) return;
    this.closed = true;
    this.active?.track.dispose();
    this.queue.length = 0;
  }
}
