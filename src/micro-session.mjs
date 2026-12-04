import { feedbackDuration } from "./feedback-timing.mjs";
import { RoundBuffer } from "./round-buffer.mjs";
import { resolveRound } from "./round-plan.mjs";
import { resolvePlan } from "./round-plan.mjs";
import { SceneScope } from "./scene-scope.mjs";
// Single scheduler: no plugin-owned RAF or countdown timers.
export class MicroSession {
  constructor({
    stage,
    input,
    resources,
    sound = () => {},
    onChange = () => {},
  }) {
    Object.assign(this, { stage, input, resources, sound, onChange });
    this.plugins = new Map();
    this.state = "home";
    this.scene = null;
    this.scope = null;
    this.elapsed = 0;
    this.index = 0;
    this.score = 0;
    this.combo = 0;
    this.lives = 3;
    this.history = [];
    this.metrics = {};
    this.last = 0;
    this.phaseTime = 0;
    this.sessionId = 0;
  }
  register(plugin) {
    if (this.plugins.has(plugin.id))
      throw Error("Duplicate plugin: " + plugin.id);
    this.plugins.set(plugin.id, plugin);
  }
  start(id) {
    const main = [...this.plugins.values()]
      .filter((p) => !p.optional)
      .map((p) => p.id);
    return this.startPlan(id ? [id] : [...main, ...main], {
      practice: !!id,
      ranked: !id,
    });
  }
  startPlan(plan, { practice = false, ranked = false } = {}) {
    const rounds = resolvePlan(plan, this.plugins);
    this.cancel();
    this.sessionId++;
    this.history = [];
    this.skipped = [];
    this.score = 0;
    this.combo = 0;
    this.lives = 3;
    this.index = 0;
    this.practice = practice;
    this.ranked = ranked;
    this.plan = rounds;
    this.next();
  }
  releaseScene() {
    const scope = this.scope;
    this.scope = null;
    this.scene = null;
    try {
      scope?.dispose();
    } catch {
      this.cleanupFailures = (this.cleanupFailures || 0) + 1;
    }
  }
  cancel() {
    this.flowRevision = (this.flowRevision || 0) + 1;
    this.buffer?.dispose();
    this.buffer = null;
    this.flowAbortCleanup?.();
    this.flowAbortCleanup = null;
    this.flowResume?.();
    this.flowResume = null;
    this.continuous = false;
    this.energyPending = null;
    this.input.enable(false);
    this.releaseScene();
    this.state = "home";
    this.onChange(this);
  }
  startFlow({
    source,
    prepare,
    signal,
    activate = async () => {},
    onSkip = () => {},
    lookahead = 2,
  }) {
    this.cancel();
    this.sessionId++;
    this.history = [];
    this.skipped = [];
    this.score = 0;
    this.combo = 0;
    this.lives = 3;
    this.index = 0;
    this.practice = false;
    this.ranked = false;
    this.continuous = true;
    this.plan = [];
    this.flowActivate = activate;
    this.flowSkip = onSkip;
    this.buffer = new RoundBuffer({
      source: () => {
        const entry = source();
        return entry ? resolveRound(entry, this.plugins) : null;
      },
      prepare,
      lookahead,
    });
    const revision = this.flowRevision,
      abort = () => {
        if (revision === this.flowRevision) this.cancel();
      };
    signal?.addEventListener("abort", abort, { once: true });
    this.flowAbortCleanup = () => signal?.removeEventListener("abort", abort);
    if (signal?.aborted) {
      abort();
      return;
    }
    return this.next();
  }
  next() {
    this.input.enable(false);
    this.releaseScene();
    if (this.resources.canContinue?.() === false) {
      this.state = "exhausted";
      this.onChange(this);
      return;
    }
    if (this.continuous) return this.loadNext();
    if (this.index >= this.plan.length || this.lives <= 0) {
      this.state = "result";
      this.onChange(this);
      return;
    }
    let ready;
    do {
      if (this.index >= this.plan.length) {
        this.state = "result";
        this.onChange(this);
        return;
      }
      this.level = this.plan[this.index++];
      this.plugin = this.plugins.get(this.level.template);
      ready = this.resources.canPlay?.(this.plugin.id, this.level) ?? {
        ready: true,
      };
      if (!ready.ready) {
        (this.skipped ??= []).push({
          id: this.plugin.id,
          reason: ready.reason,
        });
        this.ranked = false;
      }
    } while (!ready.ready);
    this.enterLevel();
  }
  async loadNext() {
    const revision = this.flowRevision,
      buffer = this.buffer;
    this.state = "loading";
    this.phaseTime = 0;
    this.input.enable(false);
    this.onChange(this);
    for (let attempt = 0; attempt < 16; attempt++) {
      let slot, activation;
      try {
        slot = this.energyPending ?? (await buffer.take());
        this.energyPending = null;
        if (revision !== this.flowRevision) return;
        if (!slot) {
          this.state = "waiting";
          this.onChange(this);
          return;
        }
        if (slot.status === "failed") throw slot.error;
        if (this.resources.canContinue?.() === false) {
          this.energyPending = slot;
          this.state = "exhausted";
          this.onChange(this);
          return;
        }
        if (this.state === "paused")
          await new Promise((resolve) => (this.flowResume = resolve));
        if (revision !== this.flowRevision) return;
        activation = await this.flowActivate(slot.entry, {
          signal: buffer.controller.signal,
        });
        if (revision !== this.flowRevision) {
          activation?.();
          return;
        }
        if (this.state === "paused")
          await new Promise((resolve) => (this.flowResume = resolve));
        if (revision !== this.flowRevision) {
          activation?.();
          return;
        }
        const ready = this.resources.canPlay?.(
          slot.entry.template,
          slot.entry,
        ) ?? { ready: true };
        if (!ready.ready) throw Error(ready.reason);
        if (this.resources.canContinue?.() === false) {
          activation?.();
          activation = null;
          this.energyPending = slot;
          this.state = "exhausted";
          this.onChange(this);
          return;
        }
        this.level = slot.entry;
        this.plugin = this.plugins.get(this.level.template);
        this.index++;
        this.last = 0;
        this.enterLevel();
        if (typeof activation === "function") this.scope.own(activation);
        return;
      } catch (error) {
        activation?.();
        if (revision !== this.flowRevision) return;
        this.skipped.push({
          id: slot?.entry.template ?? "",
          reason: String(error.message || "准备未完成"),
        });
        if (this.skipped.length > 64) this.skipped.shift();
        this.flowSkip(slot?.entry, error);
      }
    }
    if (revision !== this.flowRevision) return;
    this.state = "waiting";
    this.onChange(this);
  }
  skipCurrent(reason = "输入已中断") {
    if (!this.continuous) {
      this.pause();
      return;
    }
    this.skipped.push({ id: this.plugin?.id || "", reason });
    this.flowSkip(this.level, Error(reason));
    this.next();
  }
  enterLevel() {
    this.scope = new SceneScope();
    this.elapsed = 0;
    this.wallElapsed = 0;
    this.phaseTime = 0;
    this.outcome = null;
    this.difficulty =
      this.resources.difficulty?.(this.index, this.plugin.id, {
        practice: this.practice,
        variant: this.level.variant,
      }) ?? {};
    this.duration =
      this.difficulty.budgetMs ??
      this.plugin.duration * (this.index > 5 ? 0.82 : 1);
    this.state = "intro";
    const scope = this.scope;
    try {
      this.scene = this.plugin.create({
        stage: this.stage,
        scope: this.scope,
        ...this.resources,
        difficulty: this.difficulty,
        level: this.level,
        sound: this.sound,
        finish: (success) => {
          if (this.scope === scope && !scope.disposed) this.finish(success);
        },
      });
    } catch (error) {
      this.releaseScene();
      this.state = "home";
      this.onChange(this);
      throw error;
    }
    this.onChange(this);
  }
  finish(success) {
    if (this.state !== "active") return;
    const elapsed = this.elapsed;
    const flawless =
      !!success &&
      this.resources.roundHasDamage?.(
        this.plugin.id,
        this.scene?.snapshot?.() ?? {},
      ) !== true;
    this.state = "feedback";
    this.input.enable(false);
    this.phaseTime = 0;
    this.outcome = !!success;
    this.feedbackDuration = feedbackDuration(
      !!success,
      this.scene?.feedbackDurationMs?.(!!success),
    );
    this.scene?.feedback?.({
      success: !!success,
      elapsed,
      reason: success
        ? "complete"
        : elapsed >= this.duration
          ? "timeout"
          : "wrong",
    });
    const gain = success
      ? Math.round(100 + (1 - elapsed / this.duration) * 120 + this.combo * 20)
      : 0;
    this.score += gain;
    this.combo = success ? this.combo + 1 : 0;
    if (!success) {
      if (this.resources.spendOpportunity)
        this.resources.spendOpportunity(this.sessionId + ":" + this.index);
      else if (!this.continuous) this.lives--;
    }
    this.history.push({
      id: this.plugin.id,
      levelId: this.level.levelId,
      variant: this.level.variant,
      success: !!success,
      flawless,
      elapsed: Math.round(elapsed),
      wallElapsed: Math.round(this.wallElapsed),
      clock: this.plugin.clock ?? "wall",
      gain,
    });
    if (this.history.length > 120) this.history.shift();
    const metric = (this.metrics[this.plugin.id] ??= {
      attempts: 0,
      successes: 0,
      elapsed: 0,
    });
    metric.attempts++;
    metric.successes += success ? 1 : 0;
    metric.elapsed += elapsed;
    this.sound(success ? "success" : "failure", {
      resultToken: this.sessionId + ":" + this.index,
    });
    this.onChange(this);
  }
  pause() {
    if (!["intro", "active", "feedback", "loading"].includes(this.state))
      return;
    this.previous = this.state;
    this.state = "paused";
    this.input.enable(false);
    this.onChange(this);
  }
  resume() {
    if (this.state !== "paused") return;
    this.state = this.previous;
    this.last = 0;
    this.input.enable(this.state === "active");
    this.onChange(this);
    this.flowResume?.();
    this.flowResume = null;
  }
  tick(now) {
    const raw = this.last ? Math.max(0, now - this.last) : 0,
      dt = Math.min(80, raw);
    this.last = now;
    if (
      this.state === "paused" ||
      this.state === "home" ||
      this.state === "result" ||
      this.state === "loading" ||
      this.state === "waiting" ||
      this.state === "exhausted"
    )
      return;
    if (this.state === "intro") {
      this.scene?.prepare?.(dt);
      this.phaseTime += raw;
      if (
        this.phaseTime >= (this.resources.introDurationMs ?? 950) &&
        (this.scene?.introReady?.() ?? true)
      ) {
        this.scene?.beginPlay?.();
        this.state = "active";
        this.input.enable(true);
        this.onChange(this);
      }
      return;
    }
    if (this.state === "feedback") {
      this.phaseTime += dt;
      this.scene?.updateFeedback?.(dt);
      if (this.phaseTime >= this.feedbackDuration) this.next();
      return;
    }
    this.wallElapsed += raw;
    this.elapsed += this.plugin.clock === "simulation" ? dt : raw;
    this.scene?.update(dt);
    if (this.state === "active" && this.elapsed >= this.duration)
      this.finish(false);
  }
  snapshot() {
    return {
      state: this.state,
      continuous: !!this.continuous,
      buffer: this.buffer?.snapshot() ?? null,
      cleanupFailures: this.cleanupFailures || 0,
      plugin: this.plugin?.id,
      level: this.level ? { ...this.level } : null,
      index: this.index,
      elapsed: this.elapsed,
      wallElapsed: this.wallElapsed || 0,
      clock: this.plugin?.clock ?? "wall",
      duration: this.duration,
      score: this.score,
      combo: this.combo,
      lives: this.resources.remainingOpportunities?.() ?? this.lives,
      history: this.history.map((x) => ({ ...x })),
      metrics: JSON.parse(JSON.stringify(this.metrics)),
      scene: this.scene?.snapshot?.(),
      skipped: (this.skipped || []).map((q) => ({ ...q })),
      introTime: this.phaseTime,
      feedbackMs: this.state === "feedback" ? this.phaseTime : null,
      feedbackDurationMs: this.feedbackDuration ?? null,
      scopeSize: this.scope?.stack.length ?? 0,
    };
  }
  dispose() {
    this.cancel();
    this.plugins.clear();
    this.input.dispose();
  }
}
