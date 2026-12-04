import { PlatformError } from "./platform-bridge.mjs";
// Experimental protocol reuses only documented rank parameters; availability requires readback.
export class OfficialDirectory {
  constructor(bridge) {
    this.bridge = bridge;
    this.last = null;
  }
  async call(method, params, signal) {
    const r = await this.bridge.call("apiCall", method, params, {
      timeoutMs: 12000,
      signal,
    });
    if (r?.code !== 0)
      throw new PlatformError(
        "DIRECTORY_REJECTED",
        r?.msg || r?.message || "官方目录请求未完成",
      );
    return r.data || {};
  }
  async read(name, { signal } = {}) {
    if (!/^[A-Z]{16}$/.test(name)) throw Error("名称须为16位大写字母");
    const data = await this.call(
      "rank",
      { score_line: name, rank_dimension: "total", order: "desc", top_n: 10 },
      signal,
    );
    const codes = [];
    const add = (v) => {
      if (typeof v === "string") {
        if (v.startsWith("stage:")) codes.push(v.slice(6));
        else if (v.startsWith("[") && v.length < 16000)
          try {
            add(JSON.parse(v));
          } catch {}
      } else if (Array.isArray(v)) v.forEach(add);
      else if (v && typeof v.d === "string") add(v.d);
    };
    add(data.dims);
    add(data.self?.dims);
    for (const row of data.list || []) add(row.dims);
    const unique = [...new Set(codes)];
    if (unique.length > 1) throw Error("官方目录读回了不同版本");
    return {
      data,
      code: unique[0] || null,
      occupied: !!(data.self || data.list?.length),
    };
  }
  async probe(name, code, { signal } = {}) {
    if (
      typeof code !== "string" ||
      code.length > 4096 ||
      !/^[A-Za-z0-9._-]+$/.test(code)
    )
      throw Error("目录内容无效");
    const before = await this.read(name, { signal });
    if (before.occupied && before.code !== code) throw Error("该名称已被占用");
    let report = null;
    if (!before.occupied)
      report = await this.call(
        "rank.report",
        {
          score_line: name,
          score: 0,
          dims: JSON.stringify([
            { d: "total", order: "desc" },
            { d: "stage:" + code, order: "desc" },
          ]),
        },
        signal,
      );
    const after = await this.read(name, { signal });
    this.last = {
      name,
      writeAccepted: !before.occupied,
      sameAccountReadback: after.code === code,
      otherAccountReadback: "unverified",
      codeReturned: !!after.code,
      reportDims: !!report?.best?.dims,
      fields: Object.keys(after.data),
    };
    return this.last;
  }
}
