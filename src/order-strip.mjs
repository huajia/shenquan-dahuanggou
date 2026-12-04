// Transactional one-finger ordering. Preview never mutates the committed row;
// cancellation, off-row release and disposal leave the exact original order.
export class OrderStrip {
  constructor({
    order,
    goal,
    loose = [],
    mode = "insert",
    allowedSlots = null,
  } = {}) {
    if (!Array.isArray(order) || !Array.isArray(goal) || !Array.isArray(loose))
      throw Error("Invalid ordered strip");
    const all = [...order, ...loose];
    if (
      !all.length ||
      new Set(all).size !== all.length ||
      new Set(goal).size !== goal.length ||
      goal.length !== all.length ||
      goal.some((x) => !all.includes(x)) ||
      !["insert", "swap"].includes(mode) ||
      (allowedSlots !== null &&
        (!Array.isArray(allowedSlots) ||
          allowedSlots.some(
            (x) => !Number.isInteger(x) || x < 0 || x > goal.length,
          )))
    )
      throw Error("Invalid ordered strip");
    Object.assign(this, {
      order: [...order],
      goal: [...goal],
      loose: [...loose],
      mode,
      allowedSlots: allowedSlots ? [...allowedSlots] : null,
    });
    this.held = null;
    this.preview = -1;
    this.moves = 0;
    this.closed = false;
  }
  grab(source, index) {
    if (this.closed || this.held || !["row", "loose"].includes(source))
      return false;
    const list = source === "row" ? this.order : this.loose;
    if (!Number.isInteger(index) || index < 0 || index >= list.length)
      return false;
    this.held = { source, index, id: list[index] };
    this.preview = -1;
    return true;
  }
  hover(slot) {
    if (!this.held || this.closed) return;
    const max =
      this.held.source === "loose" ? this.order.length : this.order.length - 1;
    this.preview =
      Number.isInteger(slot) &&
      slot >= 0 &&
      slot <= max &&
      (!this.allowedSlots || this.allowedSlots.includes(slot))
        ? slot
        : -1;
  }
  cancel() {
    this.held = null;
    this.preview = -1;
  }
  release(slot) {
    if (this.closed || !this.held)
      return { changed: false, solved: this.solved() };
    this.hover(slot);
    const held = this.held,
      to = this.preview;
    this.cancel();
    if (to < 0 || (held.source === "row" && held.index === to))
      return { changed: false, solved: this.solved() };
    if (held.source === "loose") {
      this.loose.splice(held.index, 1);
      this.order.splice(to, 0, held.id);
    } else if (this.mode === "swap") {
      [this.order[held.index], this.order[to]] = [
        this.order[to],
        this.order[held.index],
      ];
    } else this.order.splice(to, 0, this.order.splice(held.index, 1)[0]);
    this.moves++;
    return {
      changed: true,
      solved: this.solved(),
      id: held.id,
      from: held.index,
      to,
      source: held.source,
    };
  }
  solved() {
    return (
      !this.loose.length &&
      this.order.length === this.goal.length &&
      this.order.every((id, i) => id === this.goal[i])
    );
  }
  snapshot() {
    return {
      order: [...this.order],
      loose: [...this.loose],
      held: this.held ? { ...this.held } : null,
      preview: this.preview,
      moves: this.moves,
      solved: this.solved(),
    };
  }
  dispose() {
    this.cancel();
    this.closed = true;
  }
}

// Bounded authoring witness, not an answer stored in player code.
export function solveOrderStrip(spec) {
  const initial = new OrderStrip(spec).snapshot(),
    queue = [{ state: initial, path: [] }],
    seen = new Set();
  for (let cursor = 0; cursor < queue.length && cursor < 10000; cursor++) {
    const { state, path } = queue[cursor],
      key = JSON.stringify([state.order, state.loose]);
    if (seen.has(key)) continue;
    seen.add(key);
    if (state.solved) return { moves: path.length, path, explored: seen.size };
    for (const source of ["row", "loose"])
      for (
        let i = 0;
        i < state[source === "row" ? "order" : "loose"].length;
        i++
      )
        for (
          let to = 0;
          to < state.order.length + (source === "loose" ? 1 : 0);
          to++
        ) {
          const model = new OrderStrip({
            ...spec,
            order: state.order,
            loose: state.loose,
          });
          model.grab(source, i);
          const result = model.release(to);
          if (result.changed)
            queue.push({
              state: model.snapshot(),
              path: [...path, { source, index: i, to, id: result.id }],
            });
        }
  }
  throw Error("No short ordering solution");
}
