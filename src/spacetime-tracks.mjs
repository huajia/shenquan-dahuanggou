const validTime = (value) => Number.isSafeInteger(value) && value >= 0;
const validPoint = (value) =>
  Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);
const samePoint = (a, b) => a.every((v, i) => v === b[i]);

// Authored spans are contiguous and half-open, except the final instant.
// Room selection never advances, rewinds or hides the underlying world state.
export function compileSpacetime({ rooms, duration, actors }) {
  if (!validTime(duration) || duration === 0)
    throw Error("Expected a positive scene duration in milliseconds");
  const scopes = new Map(rooms.map((id) => [id, []])),
    tracks = new Map();
  if (
    scopes.size !== rooms.length ||
    rooms.some((id) => typeof id !== "string" || !id)
  )
    throw Error("Invalid room IDs");
  for (const actor of actors) {
    const { id, spans } = actor;
    if (typeof id !== "string" || !id || tracks.has(id) || !spans.length)
      throw Error("Invalid actor track");
    const visited = new Set();
    const items = spans.map(({ start, end, room, from, to }, i) => {
      if (
        !validTime(start) ||
        !validTime(end) ||
        end <= start ||
        end > duration ||
        !scopes.has(room) ||
        !validPoint(from) ||
        !validPoint(to)
      ) {
        throw Error("Invalid authored span: " + id);
      }
      const previous = spans[i - 1];
      if (
        previous
          ? previous.end !== start || !samePoint(previous.to, from)
          : start !== 0
      )
        throw Error("Non-contiguous track: " + id);
      visited.add(room);
      return { start, end, room, from: from.slice(), to: to.slice() };
    });
    if (items.at(-1).end !== duration)
      throw Error("Incomplete actor track: " + id);
    tracks.set(id, items);
    for (const room of visited) scopes.get(room).push(id);
  }
  function findSpan(items, time) {
    let left = 0,
      right = items.length - 1;
    while (left < right) {
      const mid = (left + right + 1) >>> 1;
      if (items[mid].start <= time) left = mid;
      else right = mid - 1;
    }
    return items[left];
  }
  function sample(id, items, time) {
    const span = findSpan(items, time),
      ratio = (time - span.start) / (span.end - span.start);
    const point =
      ratio === 1
        ? span.to.slice()
        : span.from.map((value, i) => value + (span.to[i] - value) * ratio);
    return { id, room: span.room, point };
  }
  function clamp(time) {
    if (!Number.isFinite(time)) throw Error("Invalid seek position");
    return Math.min(duration, Math.max(0, time));
  }
  return {
    duration,
    actor(id, time) {
      const items = tracks.get(id);
      return items ? sample(id, items, clamp(time)) : null;
    },
    actorMotion(id, time) {
      const items = tracks.get(id);
      if (!items) return null;
      const now = clamp(time),
        span = findSpan(items, now);
      const velocity = span.from.map((value, index) =>
        now === duration
          ? 0
          : ((span.to[index] - value) * 1000) / (span.end - span.start),
      );
      return { velocity };
    },
    room(id, time) {
      const now = clamp(time);
      return (scopes.get(id) ?? [])
        .map((actor) => sample(actor, tracks.get(actor), now))
        .filter((p) => p.room === id);
    },
  };
}
