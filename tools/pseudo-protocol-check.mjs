function decode(text, map) {
  const re =
    /\\u\{([a-f\d]{1,6})\}|\\u([a-f\d]{4})|\\x([a-f\d]{2})|&#x([a-f\d]+);?|&#(\d+);?|&(colon|Tab|NewLine);|%([a-f\d]{2})/gi;
  let out = "",
    indices = [],
    last = 0,
    match;
  while ((match = re.exec(text))) {
    out += text.slice(last, match.index);
    for (let i = last; i < match.index; i++) indices.push(map[i]);
    let value;
    if (match[6])
      value = { colon: ":", tab: "\t", newline: "\n" }[match[6].toLowerCase()];
    else {
      const raw =
          match[1] || match[2] || match[3] || match[4] || match[5] || match[7],
        n = parseInt(raw, match[5] ? 10 : 16);
      value = n <= 0x10ffff ? String.fromCodePoint(n) : match[0];
    }
    out += value;
    for (let i = 0; i < value.length; i++) indices.push(map[match.index]);
    last = re.lastIndex;
  }
  out += text.slice(last);
  for (let i = last; i < text.length; i++) indices.push(map[i]);
  return { text: out, map: indices };
}
export function findPseudoProtocols(
  source,
  schemes = ["javascript", "vbscript"],
) {
  let text = source,
    map = Array.from({ length: source.length }, (_, i) => i);
  for (let i = 0; i < 3; i++) {
    const next = decode(text, map);
    if (next.text === text) break;
    ({ text, map } = next);
  }
  const found = [],
    seen = new Set();
  for (const scheme of schemes) {
    const pattern = scheme.split("").join("[\\x00-\\x20]*") + "[\\x00-\\x20]*:",
      re = new RegExp(pattern, "gi");
    let match;
    while ((match = re.exec(text))) {
      const index = map[match.index];
      if (seen.has(index)) continue;
      seen.add(index);
      const end = map[match.index + match[0].length - 1] + 1,
        before = source.slice(0, index),
        line = before.split("\n").length,
        column = index - before.lastIndexOf("\n");
      found.push({
        scheme,
        index,
        end,
        line,
        column,
        encoded: source.slice(index, end).toLowerCase() !== scheme + ":",
        snippet: source
          .slice(Math.max(0, index - 35), Math.min(source.length, end + 100))
          .replace(/[\r\n\t]/g, " "),
      });
      if (found.length >= 50) return found;
    }
  }
  return found.sort((a, b) => a.index - b.index);
}
