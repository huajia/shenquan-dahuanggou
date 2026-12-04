import { groundY } from "./city-world";
import { SIDE, BY_ID } from "./model.mjs";
type Puff = {
  x: number;
  z: number;
  y: number;
  at: number;
  kind: string;
  seed: number;
};
export class GardenFeedback {
  puffs: Puff[] = [];
  bounces: any[] = [];
  sound = true;
  audio: AudioContext | null = null;
  lastSound = 0;
  reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  constructor(private view: any) {}
  release() {
    for (const b of this.bounces) b.handle.release();
    this.bounces = [];
  }
  pop(model: any, indices: number[], kind: string) {
    const now = performance.now();
    for (const i of indices
      .filter((_, n) => n % Math.max(1, Math.ceil(indices.length / 8)) === 0)
      .slice(0, 8))
      this.puffs.push({
        x: (i % SIDE) + 0.5,
        z: Math.floor(i / SIDE) + 0.5,
        y: groundY(model, (i % SIDE) + 0.5, Math.floor(i / SIDE) + 0.5),
        at: now,
        kind,
        seed: i * 0.618,
      });
    this.puffs = this.puffs.slice(-48);
    this.plop(kind);
  }
  trees(shape: any, indices: number[], growing = false) {
    if (this.reduced) return;
    const ids = new Set<number>();
    for (const i of indices) {
      const x = i % SIDE,
        z = Math.floor(i / SIDE);
      for (const s of shape.structures.values())
        if (
          s.kind === "tree" &&
          s.cells.some((k: number) => (k & 63) === x && ((k >> 6) & 63) === z)
        )
          ids.add(s.id);
      if (ids.size >= 6) break;
    }
    for (const id of [...ids].slice(0, 6)) {
      const handle = this.view.stage.liftStructure(id),
        p = shape.habitatPlants?.get(id);
      if (handle)
        this.bounces.push({
          handle,
          base: Array.from(handle.base),
          at: performance.now(),
          pivot: growing && p ? [p.px, p.ground, p.pz] : null,
        });
    }
  }
  plop(kind: string) {
    const now = performance.now();
    if (!this.sound || now - this.lastSound < 100) return;
    this.lastSound = now;
    try {
      this.audio ??= new AudioContext();
      void this.audio.resume();
      const audio = this.audio,
        t = audio.currentTime,
        osc = audio.createOscillator(),
        gain = audio.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(
        kind === "water" ? 420 : kind === "rock" ? 180 : 650,
        t,
      );
      osc.frequency.exponentialRampToValueAtTime(
        kind === "water" ? 130 : kind === "rock" ? 85 : 360,
        t + 0.16,
      );
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.065, t + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
      osc.connect(gain).connect(audio.destination);
      osc.start(t);
      osc.stop(t + 0.22);
    } catch {
      /* A browser can disable audio; painting remains available. */
    }
  }
  draw(ctx: CanvasRenderingContext2D, model: any, stamp: number, signals: any) {
    for (let n = this.bounces.length - 1; n >= 0; n--) {
      const b = this.bounces[n],
        t = (stamp - b.at) / 650;
      if (t >= 1) {
        b.handle.release();
        this.bounces.splice(n, 1);
        continue;
      }
      const m = [...b.base];
      if (b.pivot) {
        const s =
          0.78 +
          0.22 * (1 - (1 - t) ** 3) +
          Math.sin(t * Math.PI * 2) * 0.035 * (1 - t);
        m[0] = m[5] = m[10] = s;
        m[12] = b.pivot[0] * (1 - s);
        m[13] = b.pivot[1] * (1 - s);
        m[14] = b.pivot[2] * (1 - s);
      } else
        m[13] +=
          (Math.sin(t * Math.PI * 2.5) * Math.exp(-t * 4) + 0.1 * (1 - t)) *
          0.32;
      b.handle.setMatrix(m);
    }
    this.puffs = this.puffs.filter(
      (p) => stamp - p.at < (this.reduced ? 250 : 850),
    );
    ctx.save();
    for (const p of this.puffs) {
      const t = Math.min(1, (stamp - p.at) / 850),
        [x, y] = this.view.worldToScreen([p.x, p.y + 0.06, p.z]),
        size = Math.min(
          35,
          Math.max(
            8,
            ((innerHeight * this.view.getCamera().zoom) / SIDE) * 0.7,
          ),
        );
      ctx.globalAlpha = (1 - t) * 0.75;
      if (p.kind === "water") {
        ctx.strokeStyle = "#e7ffff";
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.ellipse(
          x,
          y,
          size * (0.4 + t),
          size * (0.2 + t * 0.4),
          0,
          0,
          Math.PI * 2,
        );
        ctx.stroke();
      }
      if (!this.reduced)
        for (let j = 0; j < 5; j++) {
          const a = j * 1.256 + p.seed,
            r = t * size * 1.7,
            xx = x + Math.cos(a) * r,
            yy = y + Math.sin(a) * r * 0.5 - Math.sin(t * Math.PI) * size;
          ctx.fillStyle =
            p.kind === "water"
              ? "#b9eee9"
              : p.kind === "snow"
                ? "#edf6f1"
                : p.kind === "volcano"
                  ? "#f0aa5a"
                  : p.kind === "forest" || p.kind === "grass"
                    ? ["#a8cc72", "#e6d799", "#7da85c"][j % 3]
                    : "#d4b78a";
          ctx.beginPath();
          ctx.ellipse(
            xx,
            yy,
            2.2 * (1 - t) + 0.5,
            3.6 * (1 - t) + 0.5,
            a,
            0,
            Math.PI * 2,
          );
          ctx.fill();
        }
    }
    ctx.globalAlpha = 1;
    const rainy = signals.weather?.rain > 0.12,
      night = signals.time.isNight;
    // Bound decoration work independently of future population size.
    for (const a of model.animals.slice(0, 96)) {
      if (a.sheltered) continue;
      const spec = BY_ID[a.species],
        active = a.excitedUntil > model.time;
      const feeding = a.activity === "eat",
        drinking = a.activity === "drink",
        sleeping = a.activity === "sleep";
      if (!active && !sleeping && !feeding && !drinking && !rainy) continue;
      const [x, y] = this.view.worldToScreen([
        a.x,
        groundY(model, a.x, a.z) + spec.size * 0.75,
        a.z,
      ]);
      if (x < 0 || x > innerWidth || y < 65 || y > innerHeight - 90) continue;
      if (active && Math.sin(stamp * 0.003 + a.id) > 0.6) {
        ctx.font = "12px Georgia";
        ctx.fillStyle = "#deab65";
        ctx.fillText("♡", x + 8, y - 5);
      }
      if (sleeping && !a.move && a.id % 3 === 0) {
        ctx.font = "10px Georgia";
        ctx.fillStyle = night ? "#e8e3c6" : "#829270";
        ctx.globalAlpha = 0.7;
        ctx.fillText("z", x + 5, y - 6 - Math.sin(stamp * 0.001) * 3);
        ctx.globalAlpha = 1;
      }
      if ((feeding || drinking) && a.id % 3 === 0) {
        ctx.fillStyle = drinking ? "#81b9c6" : "#93ac60";
        ctx.globalAlpha = 0.72;
        ctx.beginPath();
        ctx.ellipse(
          x + 6,
          y - 7,
          drinking ? 2 : 4,
          drinking ? 3 : 1.8,
          -0.5,
          0,
          Math.PI * 2,
        );
        ctx.fill();
        ctx.globalAlpha = 1;
      }
      if (rainy && spec.biome !== "water" && a.id % 4 === 0) {
        ctx.save();
        ctx.translate(x, y - 4);
        ctx.rotate(-0.3);
        ctx.fillStyle = "#9fbe6b";
        ctx.beginPath();
        ctx.ellipse(0, 0, 8, 3.8, -0.25, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = "#658747";
        ctx.lineWidth = 0.8;
        ctx.beginPath();
        ctx.moveTo(-8, 2);
        ctx.lineTo(7, -2);
        ctx.stroke();
        ctx.restore();
      }
    }
    if (rainy) {
      const water = model.analysis.largest.water;
      ctx.strokeStyle = "#e6f6ed";
      ctx.lineWidth = 1;
      for (let n = 0; n < Math.min(14, water.length); n++) {
        const i = water[(n * 31) % water.length],
          [x, y] = this.view.worldToScreen([
            (i % SIDE) + 0.5,
            0.43,
            Math.floor(i / SIDE) + 0.5,
          ]),
          t = (stamp / 1100 + n * 0.37) % 1;
        ctx.globalAlpha = (1 - t) * 0.5;
        ctx.beginPath();
        ctx.ellipse(x, y, 2 + t * 9, 1 + t * 3, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    ctx.restore();
  }
}
