import { GestureRecognizer } from "./gesture-input.mjs";
import { SceneScope } from "./scene-scope.mjs";
import { drawTapCue } from "./tap-cue.mjs";
// Run authored teaching inputs against a disposable scene. The live scene is
// never updated, selected, scored or completed by the demonstration.
export class FirstRoundDemo {
  constructor({ create, context, driver, restoreAt = 2700, speed = 1 }) {
    this.create = create;
    this.context = context;
    this.driverFactory = driver;
    this.restoreAt = restoreAt;
    this.speed = speed;
    this.wallTime = 0;
    this.simTime = 0;
    this.scene = null;
    this.scope = null;
    this.logic = null;
    this.driver = null;
    this.result = null;
    this.cue = null;
    this.events = [];
    this.error = null;
    this.closed = false;
    this.sample = null;
    this.renderedSimTime = null;
    this.paused = false;
    context.scope?.own(() => this.dispose());
  }
  start() {
    if (this.scene || this.closed) return;
    this.scope = new SceneScope();
    const silent = () => {};
    try {
      const inputs =
        this.driverFactory.createTeachingInputs?.({
          scope: this.scope,
          time: () => this.simTime,
        }) ?? {};
      if (Object.keys(inputs).some((k) => !["mic", "tilt"].includes(k)))
        throw Error("Unsupported teaching input");
      this.teachingInputs = inputs;
      this.scene = this.create({
        ...inputs,
        stage: this.context.stage,
        art: this.context.art,
        avatarImage: this.context.avatarImage,
        avatarFromOfficial: this.context.avatarFromOfficial === true,
        ...(typeof this.context.nickname === "string"
          ? { nickname: this.context.nickname }
          : {}),
        Matter: this.context.Matter,
        level: this.context.level,
        difficulty: this.context.difficulty,
        scope: this.scope,
        sound: silent,
        haptic: silent,
        finish: (success) => {
          if (this.result === null) this.result = !!success;
        },
      });
      this.driver = this.driverFactory(this.scene.snapshot?.() ?? {}, {
        stage: this.context.stage,
        level: this.context.level,
        difficulty: this.context.difficulty,
      });
      if (Number.isFinite(this.driver?.restoreAt))
        this.restoreAt = Math.max(
          this.restoreAt,
          Math.min(2900, this.driver.restoreAt),
        );
      this.logic = new GestureRecognizer({
        hitTest: (p) => this.scene.targets?.find((t) => t.hit(p)),
        emit: (e) => {
          if (e.type === "cancel") this.cue = null;
          this.events.push({
            type: e.type,
            target: e.target,
            at: Math.round(this.simTime),
          });
          if (this.events.length > 80) this.events.shift();
        },
      });
    } catch (e) {
      this.error = String(e.message || e);
      this.dispose();
    }
  }
  point(p) {
    return {
      ...p,
      clientX: p.x,
      clientY: p.y,
      time: this.simTime,
      id: 1,
      pointerType: "touch",
      button: 0,
    };
  }
  down(p) {
    if (!p) return false;
    const accepted = this.logic.down(this.point(p));
    if (accepted) this.cue = { ...p, down: true, at: this.simTime };
    return accepted;
  }
  move(p) {
    if (!p || !this.logic?.active) return;
    this.cue = { ...p, down: true, at: this.simTime };
    this.logic.move(this.point(p));
  }
  up(p) {
    if (!p || !this.logic?.active) return;
    this.cue = { ...p, down: false, at: this.simTime };
    this.logic.up(this.point(p));
  }
  tap(p) {
    if (this.down(p)) this.up(p);
  }
  prepare(dt) {
    if (this.closed) return;
    this.wallTime += Math.max(0, dt);
    if (this.wallTime >= this.restoreAt) {
      this.dispose();
      return;
    }
    this.start();
    if (!this.scene) return;
    let left = Math.max(0, dt) * this.speed;
    try {
      while (left > 0) {
        const step = Math.min(1000 / 60, left);
        left -= step;
        this.simTime += step;
        if (this.result === null && !this.paused) {
          this.driver?.step?.(this, this.scene.snapshot?.() ?? {});
          this.logic.tick(this.simTime);
          if (this.simTime >= (this.driver?.modelStartsAt ?? 0))
            this.scene.update?.(step);
          else if (this.driver?.prepareBeforePlay) this.scene.prepare?.(step);
          if (this.result !== null) {
            this.logic.cancel();
            this.scene.feedback?.({
              success: this.result,
              elapsed: this.simTime,
              reason: "demonstration",
            });
          }
        } else this.scene.updateFeedback?.(step);
        let q = this.scene.snapshot?.() ?? {};
        if (!this.paused && this.driver?.pauseWhen?.(q)) {
          this.paused = true;
          this.logic.cancel();
          q = this.scene.snapshot?.() ?? {};
        }
        this.sample = Object.fromEntries(
          [
            "x",
            "time",
            "sensor",
            "z",
            "vz",
            "roll",
            "speed",
            "sail",
            "distance",
            "goal",
            "targetX",
            "calibration",
            "success",
            "hold",
            "holdMs",
            "bumps",
            "picks",
            "letters",
            "tail",
            "gaps",
            "slots",
            "tokens",
            "steps",
            "required",
            "move",
            "target",
            "source",
            "cat",
            "catPoint",
            "hapticRequestCount",
            "lastHapticRequest",
            "objects",
            "targets",
            "targetCount",
            "count",
            "countTicks",
            "lockTicks",
            "state",
            "isSlashReady",
            "slashes",
            "defeated",
            "remaining",
            "head",
            "headMoveTicks",
            "turning",
            "bodies",
            "dollars",
            "s",
            "wp",
            "probeHit",
            "bodyHit",
            "body",
            "actors",
            "presses",
            "attempts",
            "pickups",
            "armed",
            "bomb",
            "playerX",
            "detonations",
            "broken",
            "bubbles",
            "pole",
            "tip",
            "breaks",
            "growth",
            "shot",
            "segments",
            "turns",
            "drawnShots",
            "crossVolleys",
            "tapVolleys",
            "holdTicks",
            "ballDistance",
            "missed",
            "coins",
            "visibleObjects",
            "balloons",
            "fish",
            "attaches",
            "delivered",
            "pops",
            "wind",
            "pointer",
            "radius",
            "catPoints",
            "seats",
            "cats",
            "bowls",
            "actorScale",
            "drops",
            "chosen",
            "merges",
            "highest",
            "effects",
            "dropped",
            "hands",
            "items",
            "drawnPlayer",
            "killed",
            "hitAllies",
            "lostEnemies",
            "drawnObjs",
            "laserX",
            "drawnLaserX",
            "circles",
            "currentId",
            "drawnCurrentId",
            "drawnNextId",
            "volleys",
            "destroyed",
            "explosions",
            "smokes",
            "drawnArrows",
            "cord",
            "drawnCord",
            "transfers",
            "pos",
            "drawnPos",
            "latches",
            "drawnRope",
            "anchor",
            "player",
            "landings",
            "progress",
            "jumpWay",
            "caught",
            "points",
            "pointsHistory",
            "gold",
            "drawnGold",
            "bounced",
            "p",
            "v",
            "walls",
            "drawnWalls",
            "drawnBalls",
            "digits",
            "isErasing",
            "eraseTicks",
            "eraseFrom",
            "eraseTo",
            "arrowAngle",
            "pulses",
            "drawnLanes",
            "current",
            "currentIndex",
            "hist",
            "codeLength",
            "selector",
            "found",
            "settled",
            "stars",
            "groups",
            "erased",
            "erasingTicks",
            "erasingCount",
            "lastErased",
            "growths",
            "settlements",
            "net",
            "good",
            "lastSettlement",
            "penalties",
            "bursts",
            "splits",
            "passed",
            "barrels",
            "spikes",
            "jumping",
            "y",
            "vy",
            "throws",
            "blasts",
            "escaped",
            "explosion",
            "balls",
            "rope",
            "cuts",
            "knocks",
            "bamboos",
            "enemies",
            "attached",
            "attachedTicks",
            "climbed",
            "rides",
            "numbers",
            "jumps",
            "catches",
            "bounces",
            "visitedBars",
            "bestChain",
            "lanes",
            "paddleHits",
            "eaten",
            "collision",
            "direction",
            "correct",
            "answers",
            "answerTicks",
            "question",
            "locked",
            "rocks",
            "petals",
            "wrong",
            "switchOn",
            "live",
            "cut",
            "cleared",
            "switchPresses",
            "hidden",
            "probed",
            "odd",
            "oddSlot",
            "selected",
            "phase",
            "pulls",
            "reason",
            "pull",
            "danger",
            "stamina",
            "lastLanding",
            "coverage",
            "filled",
            "emitted",
            "spilled",
            "collected",
            "quota",
            "lost",
            "dug",
            "board",
            "marks",
            "bulbs",
            "lights",
            "lit",
            "conflicts",
            "numberConflicts",
            "unlit",
            "solved",
            "line",
            "pressedCount",
            "rebounds",
            "pieces",
            "blocked",
            "shots",
            "inserted",
            "collided",
            "amounts",
            "targetAmount",
            "tray",
            "sets",
            "side",
            "sides",
            "cargo",
            "crossings",
            "attempts",
            "lines",
            "mistakes",
            "score",
            "swaps",
            "cleared",
            "clearedTotal",
            "rejected",
            "hits",
            "crossed",
            "contacts",
            "event",
            "lastPath",
            "revealedSafe",
            "exploded",
            "outcome",
            "pairs",
            "cards",
            "pending",
            "misses",
            "released",
            "ball",
            "books",
            "done",
            "moves",
            "removed",
            "served",
            "remaining",
            "cursor",
            "cycles",
            "charges",
            "hatched",
            "bottles",
            "columns",
            "matched",
            "actions",
            "landed",
            "held",
            "ship",
          ]
            .filter((k) => q[k] !== undefined)
            .map((k) => [k, q[k]]),
        );
      }
    } catch (e) {
      this.error = String(e.message || e);
      this.dispose();
    }
  }
  draw(time) {
    if (!this.scene || this.closed) return false;
    this.scene.draw?.(this.simTime);
    this.driver?.drawCue?.(
      this.context.stage,
      this.scene.snapshot?.() ?? {},
      this.simTime,
    );
    this.renderedSimTime = this.simTime;
    if (this.cue) {
      const age = this.simTime - this.cue.at;
      if (this.cue.down || age < 320)
        drawTapCue(this.context.stage.ctx, this.cue, {
          progress: this.cue.down ? 0.35 : Math.min(1, age / 320),
          alpha: this.cue.down ? 1 : Math.max(0, 1 - age / 320),
        });
    }
    return true;
  }
  snapshot() {
    return {
      teachingInputs: Object.keys(this.teachingInputs ?? {}),
      state: this.error
        ? "error"
        : this.closed
          ? "restored"
          : this.scene
            ? "demonstration"
            : "waiting",
      wallTime: Math.round(this.wallTime),
      restoreAt: this.restoreAt,
      simTime: Math.round(this.simTime),
      renderedSimTime:
        this.renderedSimTime === null ? null : Math.round(this.renderedSimTime),
      result: this.result,
      pausedOnConsequence: this.paused,
      events: this.events.map((x) => ({ ...x })),
      error: this.error,
      cue: this.cue ? { ...this.cue } : null,
      sample: this.sample ? JSON.parse(JSON.stringify(this.sample)) : null,
      liveSceneUntouched: true,
    };
  }
  dispose() {
    if (this.closed) return;
    this.closed = true;
    this.logic?.cancel();
    try {
      this.scope?.dispose();
    } finally {
      this.scope = null;
      this.scene = null;
      this.driver = null;
    }
  }
}
export function scriptedDemo(actions) {
  return () => {
    let at = 0;
    return {
      step(d) {
        while (at < actions.length && d.simTime >= actions[at].at) {
          const a = actions[at++];
          d[a.kind](a.point);
        }
      },
    };
  };
}
export function dragDemo(from, to, { start = 450, duration = 600 } = {}) {
  let started = false,
    released = false;
  return {
    step(d) {
      if (d.simTime < start || released) return;
      if (!started) {
        d.down(from);
        started = true;
      }
      const u = Math.min(1, (d.simTime - start) / duration);
      const p = {
        x: from.x + (to.x - from.x) * u,
        y: from.y + (to.y - from.y) * u,
      };
      d.move(p);
      if (u === 1) {
        d.up(p);
        released = true;
      }
    },
  };
}
