const maxScore = 2147483647;
const validScore = (value) =>
  Number.isSafeInteger(value) && value > 0 && value <= maxScore;
export const highestScore = (rows) =>
  Math.max(
    0,
    ...rows.filter((row) => validScore(row?.score)).map((row) => row.score),
  );
export function rankAccess(bridge) {
  return {
    async read(line, top = 1, signal) {
      const result = await bridge.call(
        "apiCall",
        "rank",
        {
          score_line: line,
          rank_dimension: "total",
          order: "desc",
          top_n: top,
        },
        { timeoutMs: 3200, signal },
      );
      if (result?.code !== 0 || !Array.isArray(result.data?.list))
        throw Error("榜单读取失败");
      return result.data;
    },
    async write(line, score) {
      const result = await bridge.call(
        "apiCall",
        "rank.report",
        { score_line: line, score, dims: '[{"d":"total","order":"desc"}]' },
        { timeoutMs: 3200 },
      );
      if (result?.code !== 0) throw Error("榜单写入失败");
    },
  };
}

// Persist the batch and the chosen score before reporting. A lost response can
// then be reconciled with the player's own scoreboard row before retrying.
export function createRankTelemetry({
  rank,
  storage,
  available,
  canUpload,
  key,
  acceptLine,
  uniqueLines = [],
  previousUnique = [],
}) {
  const pending = Object.create(null),
    receipts = Object.create(null);
  let loading = null,
    flushing = null,
    saving = null,
    completedUnique = new Set(),
    observedUnique = new Set(),
    afterLine = "",
    savedText = "";
  function load() {
    if (!loading)
      loading = storage
        .get(key)
        .then((text) => {
          savedText = text || "";
          let saved;
          try {
            saved = JSON.parse(text || "null");
          } catch {
            return;
          }
          for (const [line, amount] of Object.entries(saved?.pending ?? {})) {
            if (acceptLine(line) && validScore(amount))
              pending[line] = (pending[line] ?? 0) + amount;
          }
          for (const [line, item] of Object.entries(saved?.receipts ?? {})) {
            if (
              acceptLine(line) &&
              validScore(item?.amount) &&
              item.amount <= pending[line] &&
              validScore(item?.target)
            )
              receipts[line] = item;
          }
          const previous = Array.isArray(saved?.completedUnique)
            ? saved.completedUnique
            : previousUnique
                .filter(({ field }) => saved?.[field] === true)
                .map(({ line }) => line);
          for (const line of previous)
            if (uniqueLines.includes(line)) completedUnique.add(line);
        })
        .catch((error) => {
          loading = null;
          throw error;
        });
    return loading;
  }
  async function persist() {
    for (const line of observedUnique)
      if (!completedUnique.has(line)) {
        completedUnique.add(line);
        pending[line] = 1;
      }
    const text = JSON.stringify({
      pending,
      receipts,
      completedUnique: [...completedUnique],
    });
    if (saving?.text === text) return saving.job;
    if (!saving && text === savedText) return;
    const write = {
      text,
      job: storage.set(key, text).then(() => {
        savedText = text;
      }),
    };
    saving = write;
    try {
      await write.job;
    } finally {
      if (saving === write) saving = null;
    }
  }
  async function collect(delta, unique) {
    if (!available()) return;
    for (const [line, amount] of Object.entries(delta))
      if (acceptLine(line) && validScore(amount))
        pending[line] = (pending[line] ?? 0) + amount;
    if (uniqueLines.includes(unique)) observedUnique.add(unique);
    try {
      await load();
      await persist();
    } catch {}
  }
  async function upload() {
    await load();
    await persist();
    const lines = Object.keys(pending),
      start = lines.indexOf(afterLine) + 1;
    for (const line of [...lines.slice(start), ...lines.slice(0, start)].slice(
      0,
      4,
    )) {
      if (!canUpload()) return;
      afterLine = line;
      const amount = pending[line];
      try {
        const board = await rank.read(line);
        if (!canUpload()) return;
        const self = validScore(board.self?.score) ? board.self.score : 0,
          receipt = receipts[line];
        const matched = receipt && self >= receipt.target;
        const sent = receipt?.amount ?? amount;
        if (!matched && !(uniqueLines.includes(line) && self)) {
          const target = Math.max(
            receipt?.target ?? 0,
            Math.max(self, highestScore(board.list)) + sent,
          );
          if (!validScore(target)) continue;
          receipts[line] = { amount: sent, target };
          await persist();
          if (!canUpload()) return;
          await rank.write(line, target);
        }
        pending[line] -= sent;
        if (pending[line] === 0) delete pending[line];
        delete receipts[line];
        await persist();
      } catch {}
    }
  }
  return {
    collect,
    flush() {
      if (!flushing && available() && canUpload())
        flushing = upload()
          .catch(() => {})
          .finally(() => {
            flushing = null;
          });
      return flushing;
    },
    read(lines, signal) {
      return available()
        ? readBatch(rank, lines, signal)
        : Promise.resolve(null);
    },
  };
}
async function readBatch(rank, lines, signal) {
  const results = {};
  let next = 0;
  await Promise.all(
    Array.from({ length: 3 }, async () => {
      while (next < lines.length && !signal?.aborted) {
        const line = lines[next++];
        try {
          const { list } = await rank.read(line, 1, signal);
          results[line] = highestScore(list);
        } catch {
          results[line] = null;
        }
      }
    }),
  );
  return results;
}
