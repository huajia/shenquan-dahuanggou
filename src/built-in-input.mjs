import { pinyinCharacters } from "./pinyin-characters.mjs";

const rowLetters = ["qwertyuiop", "asdfghjkl", "zxcvbnm"];
const rowNumbers = ["123", "456", "789", "0"];
const modeLabels = {
  han: "拼音",
  latin: "ABC",
  number: "123",
  symbols: "符号",
};
const special = {
  backspace: ["⌫", "退格"],
  clear: ["清空", "清空"],
  shift: ["⇧", "大写"],
  space: ["空格", "空格"],
};
const unique = (text) => [...new Set(text)];
export function pinyinCandidates(query, initial = "常用文字你好世界") {
  const key = query.toLowerCase().replaceAll("ü", "v");
  return unique(
    key
      ? (pinyinCharacters[key] ??
          Object.entries(pinyinCharacters)
            .filter(([sound]) => sound.startsWith(key))
            .map(([, chars]) => chars)
            .join(""))
      : initial,
  );
}

export function bindBuiltInInput(
  input,
  host,
  {
    state = {},
    modes = ["han", "latin", "number"],
    initialMode = modes[0],
    limit = Infinity,
    initialCandidates,
    replaceInitial,
    allowSystem = false,
    symbolRows = [],
    accept = () => true,
    onInput = () => {},
  } = {},
) {
  const doc = input.ownerDocument,
    abort = new AbortController();
  const editable = typeof input.setSelectionRange === "function";
  const listen = (el, type, fn) =>
    el.addEventListener(type, fn, { signal: abort.signal });
  const make = (tag, attrs = {}) => {
    const node = doc.createElement(tag);
    for (const [key, value] of Object.entries(attrs))
      node.setAttribute(key, value);
    return node;
  };
  const cell = (value, label = value, aria = label) => {
    const button = make("button", {
      type: "button",
      "data-name-key": value,
      "aria-label": aria,
    });
    button.textContent = label;
    return button;
  };
  const panel = make("div", {
    class: "built-in-keyboard",
    "data-built-in-input": "",
    "aria-label": "内置键盘",
  });
  const modeKeys = make("div", {
    "data-name-mode": "",
    class: "keyboard-modes",
  });
  const choices =
    modes.length > 1 ? modes.map((mode) => cell(mode, modeLabels[mode])) : [];
  modeKeys.append(
    ...choices,
    cell("clear", ...special.clear),
    cell("backspace", ...special.backspace),
  );
  const buffer = make("output", {
    "data-name-buffer": "",
    "aria-label": "拼音",
  });
  const candidates = make("div", {
    "data-name-candidates": "",
    "aria-label": "候选字",
  });
  const extra = make("div", { "data-name-pages": "" });
  const prev = cell("previous", "‹", "上一页候选字"),
    next = cell("next", "›", "下一页候选字");
  extra.append(prev, next);
  const letters = make("div", { "data-name-letters": "" });
  const extras = make("div", { class: "keyboard-extras" });
  extras.append(
    cell("shift", ...special.shift),
    cell("space", ...special.space),
  );
  panel.append(modeKeys, buffer, candidates, extra, letters, extras);
  host.append(panel);
  const system =
    allowSystem && editable
      ? make("button", {
          type: "button",
          class: "built-in-keyboard-toggle",
          "data-name-toggle": "",
        })
      : null;
  if (system) host.append(system);
  const old = {
    readOnly: input.readOnly,
    inputMode: input.getAttribute("inputmode"),
  };
  const keyboard = (state.keyboard ??= {
    native: false,
    mode: initialMode,
    letters: "",
    upper: false,
    first: true,
  });
  let from = input.value.length,
    to = from,
    page = 0;
  const select = () => {
    from = input.selectionStart ?? input.value.length;
    to = input.selectionEnd ?? from;
  };
  function render() {
    panel.hidden = keyboard.native;
    if (editable) {
      input.readOnly = !keyboard.native;
      input.inputMode = keyboard.native
        ? initialMode === "number"
          ? "numeric"
          : "text"
        : "none";
    }
    if (system)
      system.textContent = keyboard.native ? "使用内置键盘" : "切换系统键盘";
    if (keyboard.native) return;
    const { mode, upper } = keyboard,
      han = mode === "han";
    if (
      letters.dataset.mode !== mode ||
      letters.dataset.upper !== String(upper)
    ) {
      letters.dataset.mode = mode;
      letters.dataset.upper = String(upper);
      const rows =
        mode === "symbols"
          ? symbolRows
          : mode === "number"
            ? rowNumbers
            : rowLetters;
      letters.replaceChildren(
        ...rows.map((row) => {
          const line = make("div");
          line.append(
            ...Array.from(row, (key) =>
              cell(key, upper && mode === "latin" ? key.toUpperCase() : key),
            ),
          );
          return line;
        }),
      );
    }
    for (const button of choices)
      button.setAttribute(
        "aria-pressed",
        String(button.dataset.nameKey === mode),
      );
    extras.hidden = mode !== "latin" && mode !== "symbols";
    extras.querySelector("[data-name-key=shift]").hidden = mode !== "latin";
    buffer.hidden = candidates.hidden = !han;
    buffer.textContent = keyboard.letters;
    const options = han
      ? pinyinCandidates(keyboard.letters, initialCandidates)
      : [];
    const pages = Math.max(1, Math.ceil(options.length / 12));
    page = Math.min(page, pages - 1);
    extra.hidden = pages === 1;
    prev.disabled = page === 0;
    next.disabled = page === pages - 1;
    candidates.replaceChildren(
      ...options.slice(page * 12, page * 12 + 12).map((key) => cell(key)),
    );
  }
  function edit(value, backspace = false, clear = false) {
    if (
      clear ||
      (keyboard.first && !backspace && input.value === replaceInitial)
    ) {
      from = 0;
      to = input.value.length;
    }
    if (backspace && from === to)
      from -= Array.from(input.value.slice(0, from)).at(-1)?.length ?? 0;
    const draft = input.value.slice(0, from) + value + input.value.slice(to);
    if (Array.from(draft).length > limit || !accept(draft)) return false;
    keyboard.first = false;
    input.value = draft;
    from += value.length;
    to = from;
    if (editable) input.setSelectionRange(from, to);
    onInput(draft);
    return true;
  }
  listen(input, "select", select);
  listen(input, "click", select);
  if (system)
    listen(system, "click", () => {
      keyboard.native = !keyboard.native;
      keyboard.letters = "";
      page = 0;
      if (keyboard.native) {
        render();
        input.focus({ preventScroll: true });
        if (keyboard.first && input.value === replaceInitial) input.select();
      } else {
        select();
        input.blur();
        render();
      }
    });
  listen(panel, "click", (event) => {
    const key = event.target.closest("[data-name-key]")?.dataset.nameKey;
    if (!key) return;
    if (key === "previous" || key === "next") page += key === "next" ? 1 : -1;
    else {
      page = 0;
      if (modes.includes(key)) {
        keyboard.mode = key;
        keyboard.letters = "";
        keyboard.upper = false;
      } else if (key === "backspace") {
        if (keyboard.letters) keyboard.letters = keyboard.letters.slice(0, -1);
        else edit("", true);
      } else if (key === "clear") {
        keyboard.letters = "";
        edit("", false, true);
      } else if (key === "shift") keyboard.upper = !keyboard.upper;
      else if (keyboard.mode === "han" && /^[a-z]$/u.test(key)) {
        if (keyboard.letters.length < 6) keyboard.letters += key;
      } else if (
        edit(key === "space" ? " " : keyboard.upper ? key.toUpperCase() : key)
      ) {
        keyboard.letters = "";
        keyboard.upper = false;
      }
    }
    render();
  });
  render();
  return {
    pending: () => !keyboard.native && keyboard.letters.length > 0,
    dispose() {
      abort.abort();
      panel.remove();
      system?.remove();
      if (editable) {
        input.readOnly = old.readOnly;
        if (old.inputMode === null) input.removeAttribute("inputmode");
        else input.setAttribute("inputmode", old.inputMode);
      }
    },
  };
}

export const builtInInputPlugin = {
  id: "built-in-input",
  apiVersion: 1,
  provides: ["built-in-input"],
  install() {},
  register(registry) {
    registry.provide(this.id, "built-in-input", bindBuiltInInput);
  },
};

export function bindTopInputWindow(
  dialog,
  { active = () => dialog.open } = {},
) {
  const win = dialog.ownerDocument.defaultView,
    view = win.visualViewport;
  const sync = () => {
    if (!active()) return;
    const width = view?.width ?? win.innerWidth,
      height = view?.height ?? win.innerHeight;
    if (width <= 0 || height <= 0) return;
    dialog.style.setProperty("--input-view-height", height + "px");
    dialog.style.setProperty("--input-view-width", width + "px");
    dialog.style.setProperty(
      "--input-view-x",
      (view?.offsetLeft ?? 0) + width / 2 + "px",
    );
    dialog.style.setProperty("--input-view-top", (view?.offsetTop ?? 0) + "px");
  };
  win.addEventListener("resize", sync);
  for (const event of ["resize", "scroll"]) view?.addEventListener(event, sync);
  return {
    sync,
    dispose() {
      win.removeEventListener("resize", sync);
      for (const event of ["resize", "scroll"])
        view?.removeEventListener(event, sync);
    },
  };
}
