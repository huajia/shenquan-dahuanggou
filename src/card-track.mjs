// Stable identity is independent of its current slot. Only completed motions
// commit swaps; pausing or drawing has no effect on the permutation.
export class CardTrack {
  constructor({
    values,
    target,
    picks,
    swaps = [],
    turnMs = 320,
    moveMs = 720,
    restMs = 160,
  } = {}) {
    if (
      !Array.isArray(values) ||
      values.length < 2 ||
      !Number.isInteger(picks) ||
      picks < 1 ||
      values.filter((x) => x === target).length !== picks ||
      !Array.isArray(swaps) ||
      swaps.some(
        (pair) =>
          !Array.isArray(pair) ||
          pair.length !== 2 ||
          pair[0] === pair[1] ||
          pair.some((x) => !Number.isInteger(x) || x < 0 || x >= values.length),
      ) ||
      ![turnMs, moveMs, restMs].every((x) => Number.isFinite(x) && x > 0)
    )
      throw Error("Invalid card track");
    Object.assign(this, {
      target,
      picks,
      swaps: swaps.map((p) => [...p]),
      turnMs,
      moveMs,
      restMs,
    });
    this.cards = values.map((value, id) => ({
      id,
      value,
      slot: id,
      selected: false,
    }));
    this.phase = "observe";
    this.time = 0;
    this.move = 0;
    this.selected = [];
    this.correct = 0;
    this.outcome = null;
    this.closed = false;
  }
  update(dt) {
    if (this.closed || this.outcome !== null || !Number.isFinite(dt) || dt <= 0)
      return;
    if (this.phase === "observe") this.phase = "turn";
    let remaining = dt;
    while (remaining > 0 && this.phase !== "choose") {
      const budget =
          this.phase === "turn"
            ? this.turnMs
            : this.phase === "move"
              ? this.moveMs
              : this.restMs,
        step = Math.min(remaining, budget - this.time);
      this.time += step;
      remaining -= step;
      if (this.time < budget) break;
      this.time = 0;
      if (this.phase === "turn" || this.phase === "rest")
        this.phase = this.move < this.swaps.length ? "move" : "choose";
      else if (this.phase === "move") {
        const [a, b] = this.swaps[this.move],
          ca = this.cards.find((c) => c.slot === a),
          cb = this.cards.find((c) => c.slot === b);
        ca.slot = b;
        cb.slot = a;
        this.move++;
        this.phase = this.move === this.swaps.length ? "choose" : "rest";
      }
    }
  }
  pose(id) {
    const card = this.cards[id];
    if (!card) return null;
    if (this.phase !== "move")
      return { from: card.slot, to: card.slot, progress: 0, arc: 0, lift: 0 };
    const [a, b] = this.swaps[this.move],
      from = card.slot,
      to = from === a ? b : from === b ? a : from,
      t = Math.min(1, this.time / this.moveMs),
      ease = t * t * (3 - 2 * t),
      sine = Math.sin(t * Math.PI);
    return {
      from,
      to,
      progress: ease,
      arc: from === to ? 0 : sine * (from === a ? -18 : 18),
      lift: from === to ? 0 : sine * (from === a ? 32 : 8),
    };
  }
  choose(slot) {
    if (this.closed || this.phase !== "choose" || this.outcome !== null)
      return { accepted: false, outcome: this.outcome };
    const card = this.cards.find((c) => c.slot === slot);
    if (!card || card.selected)
      return { accepted: false, outcome: this.outcome };
    card.selected = true;
    this.selected.push(card.id);
    const match = card.value === this.target;
    this.correct += match ? 1 : 0;
    if (this.selected.length === this.picks) {
      this.outcome = this.correct === this.picks;
      this.phase = "result";
    }
    return { accepted: true, match, outcome: this.outcome, id: card.id };
  }
  feedback(success) {
    if (this.closed) return;
    this.outcome = !!success;
    this.phase = "result";
    this.time = 0;
  }
  snapshot() {
    return {
      phase: this.phase,
      time: this.time,
      move: this.move,
      turns: this.swaps.length,
      picks: this.selected.length,
      required: this.picks,
      correct: this.correct,
      target: this.target,
      outcome: this.outcome,
      cards: this.cards.map((c) => ({
        ...c,
        mine: c.value === this.target,
        revealed: c.selected,
        pose: this.pose(c.id),
      })),
    };
  }
  dispose() {
    this.closed = true;
  }
}
