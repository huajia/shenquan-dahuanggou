const valid = (p) => Number.isFinite(p?.x) && Number.isFinite(p?.y);
export class DragPlacement {
  constructor() {
    this.held = null;
    this.closed = false;
  }
  begin(id, origin, pointer) {
    if (this.closed || this.held || !valid(origin) || !valid(pointer))
      return false;
    this.held = {
      id,
      start: { ...origin },
      point: { ...origin },
      offset: { x: origin.x - pointer.x, y: origin.y - pointer.y },
    };
    return true;
  }
  move(p) {
    if (this.closed || !this.held || !valid(p)) return false;
    this.held.point = {
      x: p.x + this.held.offset.x,
      y: p.y + this.held.offset.y,
    };
    return true;
  }
  drop(p) {
    if (!this.move(p)) {
      this.cancel();
      return null;
    }
    const h = this.held;
    this.held = null;
    return { id: h.id, start: { ...h.start }, point: { ...h.point } };
  }
  cancel() {
    this.held = null;
  }
  snapshot() {
    return this.held
      ? {
          id: this.held.id,
          start: { ...this.held.start },
          point: { ...this.held.point },
        }
      : null;
  }
  dispose() {
    this.cancel();
    this.closed = true;
  }
}
