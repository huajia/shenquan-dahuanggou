import { GestureRecognizer } from "./gesture-input.mjs";
// Demonstrations enter through the same hit testing and gesture recognizer as a finger.
export class VirtualFinger {
  constructor({ hitTest, emit = () => {} }) {
    this.time = 0;
    this.motion = null;
    this.point = null;
    this.down = false;
    this.trace = [];
    this.input = new GestureRecognizer({
      hitTest,
      emit: (e) => {
        this.trace.push({
          time: this.time,
          type: e.type,
          target: e.target,
          x: e.point.x,
          y: e.point.y,
        });
        emit(e);
      },
    });
  }
  event(p) {
    return {
      ...p,
      clientX: p.x,
      clientY: p.y,
      id: 1,
      pointerType: "touch",
      button: 0,
      time: this.time,
    };
  }
  drag(from, to, duration = 420) {
    if (this.motion || !Number.isFinite(duration) || duration < 80)
      return false;
    this.point = { ...from };
    if (!this.input.down(this.event(from))) return false;
    this.down = true;
    this.motion = {
      from: { ...from },
      to: { ...to },
      start: this.time,
      duration,
    };
    return true;
  }
  update(dt) {
    if (!Number.isFinite(dt) || dt < 0) return;
    this.time += dt;
    const m = this.motion;
    if (m) {
      const u = Math.min(1, (this.time - m.start) / m.duration),
        a = u * u * (3 - 2 * u);
      this.point = {
        x: m.from.x + (m.to.x - m.from.x) * a,
        y: m.from.y + (m.to.y - m.from.y) * a,
      };
      this.input.move(this.event(this.point));
      if (u === 1) {
        this.input.up(this.event(this.point));
        this.down = false;
        this.motion = null;
      }
    }
    this.input.tick(this.time);
  }
  draw(c) {
    if (!this.point) return;
    c.save();
    c.fillStyle = this.down ? "#ffffffdc" : "#ffffff99";
    c.strokeStyle = "#8c6d8177";
    c.lineWidth = 2;
    c.beginPath();
    c.arc(this.point.x, this.point.y, this.down ? 12 : 9, 0, Math.PI * 2);
    c.fill();
    c.stroke();
    c.restore();
  }
  dispose() {
    this.input.cancel();
    this.motion = null;
    this.down = false;
    this.point = null;
  }
}
