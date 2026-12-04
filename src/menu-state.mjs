// State only. Artwork, labels, DOM structure, emphasis and business effects belong to the project.
const ids = (items) => {
  const map = new Map();
  for (const item of items) {
    if (typeof item.id !== "string" || !item.id || map.has(item.id))
      throw Error("Menu item IDs must be unique nonempty strings");
    map.set(item.id, Object.freeze({ ...item }));
  }
  return map;
};
export class MenuSelection {
  constructor({
    items = [],
    mode = "single",
    min = 1,
    max = mode === "single" ? 1 : Infinity,
    selected = [],
  } = {}) {
    if (
      !["single", "multiple"].includes(mode) ||
      !Number.isInteger(min) ||
      min < 0 ||
      !(max === Infinity || Number.isInteger(max)) ||
      max < min ||
      (mode === "single" && max !== 1)
    )
      throw Error("Invalid selection constraints");
    Object.assign(this, { mode, min, max });
    this.items = ids(items);
    this.selected = new Set();
    for (const id of selected) {
      if (
        !this.items.has(id) ||
        this.items.get(id).disabled ||
        this.selected.has(id) ||
        this.selected.size >= max
      )
        throw Error("Invalid initial selection");
      this.selected.add(id);
    }
  }
  toggle(id) {
    const item = this.items.get(id);
    if (!item || item.disabled)
      return { changed: false, reason: "unavailable" };
    if (this.selected.has(id)) {
      if (this.mode === "single" && this.min > 0)
        return { changed: false, reason: "already-selected" };
      this.selected.delete(id);
      return { changed: true };
    }
    if (this.mode === "single") this.selected.clear();
    else if (this.selected.size >= this.max)
      return { changed: false, reason: "maximum" };
    this.selected.add(id);
    return { changed: true };
  }
  reconcile(items) {
    const next = ids(items),
      removed = [];
    for (const id of this.selected)
      if (!next.has(id) || next.get(id).disabled) {
        this.selected.delete(id);
        removed.push(id);
      }
    this.items = next;
    return Object.freeze(removed);
  }
  clear() {
    this.selected.clear();
  }
  snapshot() {
    const selected = Object.freeze([...this.selected]);
    return Object.freeze({
      mode: this.mode,
      min: this.min,
      max: this.max,
      selected,
      count: selected.length,
      canConfirm: selected.length >= this.min && selected.length <= this.max,
    });
  }
  confirm() {
    const state = this.snapshot();
    if (!state.canConfirm) throw Error("Selection is incomplete");
    return state.selected;
  }
}
export class MenuSections {
  constructor({ sections = [], selected = null } = {}) {
    this.selected = selected;
    this.update(sections);
  }
  update(sections) {
    const next = ids(sections);
    this.sections = new Map([...next].filter(([, s]) => s.available !== false));
    if (!this.sections.has(this.selected))
      this.selected = this.sections.keys().next().value ?? null;
    return this.snapshot();
  }
  select(id) {
    if (!this.sections.has(id)) return false;
    this.selected = id;
    return true;
  }
  snapshot() {
    return Object.freeze({
      selected: this.selected,
      available: Object.freeze([...this.sections.keys()]),
    });
  }
}
export function menuScrollState(
  { scrollHeight, clientHeight, scrollTop },
  { epsilon = 4 } = {},
) {
  if (
    ![scrollHeight, clientHeight, scrollTop, epsilon].every(Number.isFinite) ||
    epsilon < 0 ||
    scrollHeight < 0 ||
    clientHeight < 0
  )
    throw Error("Invalid scroll geometry");
  const max = Math.max(0, scrollHeight - clientHeight),
    top = Math.max(0, Math.min(max, scrollTop));
  return Object.freeze({
    overflow: clientHeight > 0 && max > epsilon,
    moreAbove: clientHeight > 0 && top > epsilon,
    moreBelow: clientHeight > 0 && max - top > epsilon,
  });
}
export function bindMenuScroll(
  root,
  {
    onChange,
    isOpen = () => root.getClientRects().length > 0,
    window: win = root.ownerDocument.defaultView,
    request = (fn) => win.requestAnimationFrame(fn),
    cancel = (id) => win.cancelAnimationFrame(id),
  } = {},
) {
  if (typeof onChange !== "function")
    throw Error("A project-owned scroll presentation callback is required");
  let frame = null,
    closed = false,
    last = null;
  const ancestors = [];
  for (let p = root; p; p = p.parentElement) ancestors.push(p);
  const update = () => {
    frame = null;
    if (closed) return;
    const state = isOpen()
        ? menuScrollState(root)
        : { overflow: false, moreAbove: false, moreBelow: false },
      key = JSON.stringify(state);
    if (key !== last) {
      last = key;
      onChange(state);
    }
  };
  const refresh = () => {
    if (!closed && frame === null) frame = request(update);
  };
  const resize = win.ResizeObserver ? new win.ResizeObserver(refresh) : null,
    observed = new Set();
  resize?.observe(root);
  const sync = () => {
    const children = new Set(root.children);
    for (const child of observed)
      if (!children.has(child)) {
        resize?.unobserve(child);
        observed.delete(child);
      }
    for (const child of children)
      if (!observed.has(child)) {
        resize?.observe(child);
        observed.add(child);
      }
  };
  sync();
  const mutations = win.MutationObserver
    ? new win.MutationObserver(() => {
        sync();
        refresh();
      })
    : null;
  mutations?.observe(root, {
    subtree: true,
    childList: true,
    characterData: true,
  });
  for (const parent of ancestors)
    mutations?.observe(parent, {
      attributes: true,
      attributeFilter: ["open", "hidden", "class", "style"],
    });
  root.addEventListener("scroll", refresh, { passive: true });
  root.addEventListener("load", refresh, true);
  win.addEventListener("resize", refresh);
  refresh();
  return {
    refresh,
    dispose() {
      if (closed) return;
      closed = true;
      if (frame !== null) cancel(frame);
      frame = null;
      resize?.disconnect();
      observed.clear();
      mutations?.disconnect();
      root.removeEventListener("scroll", refresh);
      root.removeEventListener("load", refresh, true);
      win.removeEventListener("resize", refresh);
    },
  };
}
