import { TerrainSphere } from "./terrain-sphere.mjs";

const interval = 1000 / 120;
const blend = (a, b, t) => a.map((x, i) => x + (b[i] - x) * t);
const pointAt = (a, v, seconds) => a.map((x, i) => x + v[i] * seconds);
const validPoint = (p) =>
  Array.isArray(p) && p.length === 3 && p.every(Number.isFinite);

// A straight-moving trigger touches a stationary proxy. The impulse and the
// first floor contact are sampled once and can then be read in any time order.
export function bakePropContact({ field, trigger, prop, duration = 2000 }) {
  if (
    ![trigger?.origin, trigger?.velocity, prop?.position].every(validPoint) ||
    ![trigger.radius, prop.radius, prop.transfer, duration].every(
      Number.isFinite,
    ) ||
    trigger.radius < 0 ||
    prop.radius <= 0 ||
    prop.transfer < 0 ||
    prop.transfer > 1 ||
    duration <= 0 ||
    duration > 15000
  ) {
    throw Error("Invalid prop contact plan");
  }
  const origin = trigger.origin.slice(),
    velocity = trigger.velocity.slice(),
    initial = prop.position.slice();
  const offset = origin.map((x, i) => x - initial[i]),
    distance = trigger.radius + prop.radius;
  const a = velocity.reduce((sum, v) => sum + v * v, 0),
    b = offset.reduce((sum, v, i) => sum + v * velocity[i], 0);
  const c = offset.reduce((sum, v) => sum + v * v, 0) - distance * distance;
  const disc = b * b - a * c,
    seconds =
      c <= 0
        ? 0
        : a > 0 && b < 0 && disc >= 0
          ? c / (-b + Math.sqrt(disc))
          : Infinity;
  const time = seconds * 1000;
  const query = (ms) => {
    if (!Number.isFinite(ms)) throw Error("Invalid contact track time");
    return ms;
  };
  if (time > duration)
    return {
      hit: null,
      landing: null,
      sample(ms) {
        return {
          trigger:
            query(ms) < 0 || ms > duration
              ? null
              : pointAt(origin, velocity, ms / 1000),
          prop: initial.slice(),
        };
      },
    };
  const hit = { time, point: pointAt(origin, velocity, seconds) };
  const sphere = new TerrainSphere({
    field,
    position: initial,
    radius: prop.radius,
    velocity: velocity.map((v) => v * prop.transfer),
    restitution: prop.restitution,
    rollingDrag: prop.rollingDrag,
    gravity: prop.gravity,
  });
  const frames = [initial];
  let landing = null;
  for (let elapsed = 0; elapsed < duration - time; elapsed += interval) {
    sphere.step(interval);
    frames.push(sphere.position.slice());
    if (!landing && sphere.lastContact) {
      landing = {
        time: time + sphere.lastContact.time,
        point: sphere.lastContact.point.slice(),
      };
    }
  }
  return {
    hit,
    landing,
    sample(ms) {
      query(ms);
      if (ms < time)
        return {
          trigger: ms < 0 ? null : pointAt(origin, velocity, ms / 1000),
          prop: initial.slice(),
        };
      const step = Math.min(
          frames.length - 1,
          (Math.min(ms, duration) - time) / interval,
        ),
        before = Math.floor(step);
      return {
        trigger: null,
        prop: blend(
          frames[before],
          frames[Math.min(frames.length - 1, before + 1)],
          step - before,
        ),
      };
    },
  };
}
