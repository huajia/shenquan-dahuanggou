// Gesture decisions are independent of DOM, projection and rendering.
export class GestureRecognizer {
  constructor({
    hitTest,
    emit = () => {},
    dragPx = 8,
    doubleMs = 420,
    doublePx = 26,
    holdMs = 420,
  } = {}) {
    Object.assign(this, { hitTest, emit, dragPx, doubleMs, doublePx, holdMs });
    this.active = null;
    this.pending = null;
  }
  fire(type, state, point) {
    const event = {
      type,
      target: state.target.id,
      point,
      start: state.start,
      pointerType: state.pointerType,
    };
    this.emit(event);
    state.target[type]?.(event);
  }
  tick(time) {
    if (this.pending && time >= this.pending.until) this.flushTap();
    const a = this.active;
    if (
      a &&
      !a.dragging &&
      !a.held &&
      a.target.holdstart &&
      time - a.time >= (a.target.holdMs ?? this.holdMs)
    ) {
      a.held = true;
      this.pending = null;
      this.fire("holdstart", a, a.last);
    }
  }
  flushTap() {
    const p = this.pending;
    this.pending = null;
    if (p) this.fire("tap", p.state, p.point);
  }
  down(p) {
    if (![p?.x, p?.y, p?.clientX, p?.clientY, p?.time].every(Number.isFinite))
      return false;
    this.tick(p.time);
    if (this.active || p.button > 0) return false;
    const target = this.hitTest(p);
    if (!target) return false;
    if (this.pending && this.pending.state.target.id !== target.id)
      this.flushTap();
    this.active = {
      target,
      id: p.id,
      start: p,
      last: p,
      time: p.time,
      pointerType: p.pointerType,
      dragging: false,
      held: false,
    };
    this.fire("press", this.active, p);
    return true;
  }
  move(p) {
    const a = this.active;
    if (!a || a.id !== p.id) return;
    if (![p.x, p.y, p.clientX, p.clientY, p.time].every(Number.isFinite)) {
      this.cancel();
      return;
    }
    a.last = p;
    const dragPx =
      Number.isFinite(a.target.dragPx) && a.target.dragPx >= 0
        ? a.target.dragPx
        : this.dragPx;
    if (
      !a.dragging &&
      Math.hypot(p.clientX - a.start.clientX, p.clientY - a.start.clientY) >=
        dragPx
    ) {
      a.dragging = true;
      this.pending = null;
      if (a.held) {
        this.fire("cancel", a, p);
        a.held = false;
      }
      this.fire("dragstart", a, p);
    }
    if (a.dragging) this.fire("drag", a, p);
  }
  up(p) {
    const a = this.active;
    if (!a || a.id !== p.id) return;
    if (![p.x, p.y, p.clientX, p.clientY, p.time].every(Number.isFinite)) {
      this.cancel();
      return;
    }
    this.move(p);
    this.tick(p.time);
    this.active = null;
    if (a.dragging) this.fire("drop", a, p);
    else if (a.held) this.fire("holdend", a, p);
    else if (this.hitTest(p)?.id === a.target.id) {
      if (!a.target.doubletap) this.fire("tap", a, p);
      else {
        const old = this.pending;
        const same =
          old &&
          old.state.target.id === a.target.id &&
          old.state.pointerType === a.pointerType &&
          p.time <= old.until &&
          Math.hypot(
            p.clientX - old.point.clientX,
            p.clientY - old.point.clientY,
          ) <= this.doublePx;
        if (same) {
          this.pending = null;
          this.fire("doubletap", a, p);
        } else {
          this.flushTap();
          this.pending = {
            state: a,
            point: p,
            until: p.time + (a.target.doubleMs ?? this.doubleMs),
          };
        }
      }
    } else this.fire("cancel", a, p);
  }
  cancel() {
    const a = this.active;
    this.active = null;
    this.pending = null;
    if (a) this.fire("cancel", a, a.last);
  }
}

export class SingleFingerInput {
  constructor(element, { toLocal, hitTest, emit } = {}) {
    this.element = element;
    this.enabled = true;
    this.toLocal = toLocal;
    this.events = [];
    this.logic = new GestureRecognizer({
      hitTest,
      emit: (e) => {
        this.events.push({ type: e.type, target: e.target });
        if (this.events.length > 120) this.events.shift();
        emit?.(e);
      },
    });
    const listen = (target, type, fn, options) => {
      target.addEventListener(type, fn, options);
      this.cleanups.push(() => target.removeEventListener(type, fn, options));
    };
    this.cleanups = [];
    this.point = (e) => ({
      ...toLocal(e.clientX, e.clientY),
      clientX: e.clientX,
      clientY: e.clientY,
      id: e.pointerId,
      pointerType: e.pointerType,
      button: e.button,
      time: performance.now(),
    });
    listen(
      element,
      "pointerdown",
      (e) => {
        if (this.enabled && this.logic.down(this.point(e))) {
          e.preventDefault();
          try {
            element.setPointerCapture(e.pointerId);
          } catch {}
        }
      },
      { passive: false },
    );
    listen(
      window,
      "pointermove",
      (e) => {
        if (!this.enabled || this.logic.active?.id !== e.pointerId) return;
        e.preventDefault();
        const samples = e.getCoalescedEvents?.() || [];
        for (const s of samples) this.logic.move(this.point(s));
        this.logic.move(this.point(e));
      },
      { passive: false, capture: true },
    );
    listen(
      window,
      "pointerup",
      (e) => {
        if (this.logic.active?.id === e.pointerId) {
          e.preventDefault();
          this.logic.up(this.point(e));
        }
      },
      { passive: false, capture: true },
    );
    listen(window, "pointercancel", (e) => {
      if (this.logic.active?.id === e.pointerId) this.logic.cancel();
    });
    // A host gesture, native sheet or viewport transition may revoke capture.
    // End the drag rather than recapturing a pointer whose release may never arrive.
    listen(element, "lostpointercapture", (e) => {
      if (this.logic.active?.id === e.pointerId) this.logic.cancel();
    });
    listen(window, "blur", () => this.logic.cancel());
    listen(element, "contextmenu", (e) => e.preventDefault());
  }
  update(now) {
    if (this.enabled) this.logic.tick(now);
  }
  enable(value) {
    this.enabled = value;
    if (!value) this.logic.cancel();
  }
  dispose() {
    this.logic.cancel();
    this.cleanups.forEach((fn) => fn());
    this.cleanups = [];
  }
}
