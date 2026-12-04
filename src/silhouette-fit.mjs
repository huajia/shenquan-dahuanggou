import { DragPlacement } from "./drag-placement.mjs";
const cells = (mask, turn) => {
  const raw = mask.map(([x, y]) => {
      for (let i = 0; i < turn; i++) [x, y] = [-y, x];
      return [x, y];
    }),
    minX = Math.min(...raw.map((p) => p[0])),
    minY = Math.min(...raw.map((p) => p[1]));
  return raw
    .map(([x, y]) => [x - minX, y - minY])
    .sort((a, b) => a[1] - b[1] || a[0] - b[0]);
};
export const rotatedCells = (mask, turn = 0) =>
  cells(mask, ((turn % 4) + 4) % 4);
export const sameMask = (a, b) =>
  JSON.stringify(cells(a, 0)) === JSON.stringify(cells(b, 0));
export function maskContains(mask, p, center, cell = 18) {
  const w = (Math.max(...mask.map((p) => p[0])) + 1) * cell,
    h = (Math.max(...mask.map((p) => p[1])) + 1) * cell,
    x = Math.floor((p.x - center.x + w / 2) / cell),
    y = Math.floor((p.y - center.y + h / 2) / cell);
  return mask.some((q) => q[0] === x && q[1] === y);
}
export class SilhouetteFit {
  constructor({ pieces, goal, goalPoint, cell = 18 }) {
    if (!pieces?.length || !goal?.length || !Number.isFinite(cell) || cell <= 0)
      throw Error("Invalid silhouette puzzle");
    this.pieces = pieces.map((p) => ({
      ...p,
      cells: p.cells.map((q) => [...q]),
      turn: p.turn ?? 0,
      origin: { ...p.origin },
    }));
    this.goal = goal.map((p) => [...p]);
    this.goalPoint = { ...goalPoint };
    this.cell = cell;
    this.drag = new DragPlacement();
    this.rotations = 0;
    this.moves = 0;
    this.wrong = 0;
    this.mark = null;
    this.outcome = null;
    this.reason = null;
    this.closed = false;
  }
  shape(i) {
    return rotatedCells(this.pieces[i].cells, this.pieces[i].turn);
  }
  grab(i, p) {
    return (
      !this.closed &&
      this.outcome === null &&
      !!this.pieces[i] &&
      this.drag.begin(i, this.pieces[i].origin, p)
    );
  }
  move(p) {
    return this.drag.move(p);
  }
  rotate(i) {
    if (
      this.closed ||
      this.outcome !== null ||
      this.drag.held ||
      !this.pieces[i]
    )
      return false;
    this.pieces[i].turn = (this.pieces[i].turn + 1) % 4;
    this.rotations++;
    return true;
  }
  drop(p) {
    if (this.closed || this.outcome !== null) return false;
    const d = this.drag.drop(p);
    if (!d) return false;
    if (
      Math.hypot(d.point.x - this.goalPoint.x, d.point.y - this.goalPoint.y) >
      25
    )
      return false;
    const shape = this.shape(d.id);
    this.moves++;
    this.mark = {
      index: d.id,
      center: { ...this.goalPoint },
      cells: shape.map((p) => [...p]),
    };
    this.outcome = sameMask(shape, this.goal);
    this.reason = this.outcome ? "fitted" : "shape-mismatch";
    if (!this.outcome) this.wrong++;
    return true;
  }
  cancel() {
    this.drag.cancel();
  }
  expire() {
    if (!this.closed && this.outcome === null) {
      this.outcome = false;
      this.reason = "timeout";
      this.cancel();
    }
  }
  snapshot() {
    return {
      pieces: this.pieces.map((p, i) => ({
        ...p,
        origin: { ...p.origin },
        cells: this.shape(i),
      })),
      goal: this.goal.map((p) => [...p]),
      goalPoint: { ...this.goalPoint },
      cell: this.cell,
      held: this.drag.snapshot(),
      rotations: this.rotations,
      moves: this.moves,
      wrong: this.wrong,
      mark: this.mark
        ? {
            ...this.mark,
            center: { ...this.mark.center },
            cells: this.mark.cells.map((p) => [...p]),
          }
        : null,
      outcome: this.outcome,
      reason: this.reason,
      closed: this.closed,
    };
  }
  dispose() {
    this.closed = true;
    this.drag.dispose();
  }
}
