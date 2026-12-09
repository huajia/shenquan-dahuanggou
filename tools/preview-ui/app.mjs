import {
  previewDevices,
  orientedViewport,
  previewHostOverrides,
} from "./devices.mjs";
const $ = (selector) => document.querySelector(selector),
  frame = $("#preview"),
  stage = $("#stage"),
  screen = $("#screen"),
  wrap = $("#screen-wrap");
const config = await fetch("/api/config").then((response) => response.json());
const params = new URLSearchParams(location.search),
  requestedSize = params.get("size"),
  validSize =
    /^\d{3,4}x\d{3,4}$/.test(requestedSize ?? "") &&
    requestedSize
      .split("x")
      .every((n) => Number(n) >= 240 && Number(n) <= 2048),
  state = {
    app: config.apps.some((app) => String(app.id) === params.get("app"))
      ? params.get("app")
      : "0",
    mode: config.modes.some((mode) => mode.id === params.get("mode"))
      ? params.get("mode")
      : (config.defaultMode ?? "official-preview"),
    size: validSize ? requestedSize : "390x844",
    orientation:
      params.get("orientation") === "landscape" ? "landscape" : "portrait",
  },
  errors = [];
const entryQuery = params.get("entryQuery")?.startsWith("?")
  ? params.get("entryQuery")
  : "";
const hostOverrides = previewHostOverrides(params);
for (const groupName of ["iPhone", "iPad"]) {
  const group = document.createElement("optgroup");
  group.label = groupName;
  for (const device of previewDevices.filter(
    (device) => device.group === groupName,
  )) {
    const option = document.createElement("option");
    option.value = device.width + "x" + device.height;
    option.textContent =
      device.name + " · " + device.width + " × " + device.height;
    group.append(option);
  }
  $("#size").append(group);
}
if (![...$("#size").options].some((option) => option.value === state.size)) {
  const option = document.createElement("option");
  option.value = state.size;
  option.textContent = "QA自定尺寸 · " + state.size.replace("x", " × ");
  $("#size").append(option);
}
$("#size").value = state.size;
for (const app of config.apps) {
  const option = document.createElement("option");
  option.value = app.id;
  option.textContent = app.title;
  $("#app").append(option);
}
$("#app").value = state.app;
const labels = {
  "official-preview": "官方预览组件",
  "official-device": "官方组件 · 设备适配",
  direct: "直接打开",
  "iqiyi-share": "顶部占位压力检查",
  "creator-preview": "窄框压力检查",
};
function setControls(open) {
  document.body.classList.toggle("controls-hidden", !open);
  $("#toggle-controls").setAttribute("aria-expanded", String(open));
  $("#toggle-controls").textContent = open ? "收起设置" : "预览设置";
  requestAnimationFrame(fit);
}
$("#toggle-controls").onclick = () =>
  setControls(document.body.classList.contains("controls-hidden"));
if (matchMedia("(max-width:750px)").matches) setControls(false);
for (const mode of config.modes.filter(
  (mode) => !["iqiyi-share", "creator-preview"].includes(mode.id),
)) {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = labels[mode.id];
  button.dataset.mode = mode.id;
  button.onclick = () => {
    if (state.mode !== mode.id) {
      state.mode = mode.id;
      load();
    }
  };
  $("#modes").append(button);
}
function geometry() {
  const [w, h] = state.size.split("x").map(Number),
    size = orientedViewport({ width: w, height: h }, state.orientation),
    fixed =
      state.mode === "creator-preview" || state.mode === "official-preview",
    width = fixed ? 300 : size.width,
    height = fixed ? 650 : size.height,
    top =
      hostOverrides.topBarPx ??
      (fixed || state.mode === "official-device"
        ? 64
        : state.mode === "iqiyi-share"
          ? Math.round((width * 56) / 375)
          : 0),
    bottom = hostOverrides.bottomBarPx ?? 0;
  return {
    width,
    height,
    appWidth: Math.min(
      hostOverrides.frameWidth ?? (fixed ? 300 : width),
      width,
    ),
    appHeight: Math.min(
      hostOverrides.frameHeight ?? (fixed ? 586 : height - top - bottom),
      height - top - bottom,
    ),
  };
}
function fit() {
  const g = geometry(),
    scale = Math.min(
      1,
      (stage.clientWidth - 24) / g.width,
      (stage.clientHeight - 24) / g.height,
    );
  wrap.style.width = g.width * scale + "px";
  wrap.style.height = g.height * scale + "px";
  screen.style.width = g.width + "px";
  screen.style.height = g.height + "px";
  screen.style.transform = "scale(" + scale + ")";
}
new ResizeObserver(fit).observe(stage);
function renderErrors() {
  const count = errors.length;
  $("#error-count").textContent = count;
  $("#error-count").classList.toggle("bad", !!count);
  $("#error-list").replaceChildren();
  for (const row of errors) {
    const li = document.createElement("li");
    li.textContent = row.message;
    const small = document.createElement("small");
    small.textContent = [row.file, row.line ? "行 " + row.line : ""]
      .filter(Boolean)
      .join(" · ");
    li.append(small);
    $("#error-list").append(li);
  }
}
function clear() {
  errors.length = 0;
  renderErrors();
}
function load() {
  const g = geometry();
  clear();
  $("#status").textContent = "正在打开应用…";
  $("#dimensions").textContent = g.appWidth + " × " + g.appHeight;
  $("#stage-name").textContent = labels[state.mode];
  $("#portrait").setAttribute(
    "aria-pressed",
    String(state.orientation === "portrait"),
  );
  $("#landscape").setAttribute(
    "aria-pressed",
    String(state.orientation === "landscape"),
  );
  $("#mode-note").textContent = state.mode.startsWith("official-")
    ? "使用官方校验、解压、Service Worker 和预览组件；设备模式仅调整组件宽高。"
    : state.mode === "creator-preview" || state.mode === "official-preview"
      ? "后台固定为300 × 586；选择设备或方向后切换到分享预览。"
      : state.mode === "iqiyi-share"
        ? "保留顶部邀请栏，检查非全屏时的实际画面。"
        : "按逻辑尺寸排版；预览缩放不改变作品内容区。";
  for (const button of $("#modes").children)
    button.setAttribute(
      "aria-pressed",
      String(button.dataset.mode === state.mode),
    );
  $("#open").href = "/app/" + state.app + "/index.html" + entryQuery;
  frame.src = state.mode.startsWith("official-")
    ? "/official?" +
      new URLSearchParams({
        app: state.app,
        entryQuery,
        ...(state.mode === "official-device"
          ? { width: g.width, height: g.height }
          : {}),
      })
    : state.mode === "direct"
      ? $("#open").getAttribute("href")
      : "/host?" +
        new URLSearchParams({
          app: state.app,
          mode: state.mode,
          width: g.width,
          height: g.height,
          entryQuery,
          ...hostOverrides,
        });
  history.replaceState(
    null,
    "",
    "/?" +
      new URLSearchParams({
        app: state.app,
        mode: state.mode,
        size: state.size,
        orientation: state.orientation,
        ...hostOverrides,
        ...(entryQuery ? { entryQuery } : {}),
      }),
  );
  fit();
  checkPackage();
}
let checkSequence = 0;
async function checkPackage() {
  const sequence = ++checkSequence;
  try {
    const report = await fetch("/api/package?app=" + state.app).then(
      (response) => response.json(),
    );
    if (sequence !== checkSequence) return;
    $("#bytes").textContent =
      "解压 " +
      (report.unpackedBytes / 1e6).toFixed(2) +
      " / " +
      report.maxUnpackedBytes / 1e6 +
      " MB";
    $("#bytes").classList.toggle(
      "bad",
      report.unpackedBytes > report.maxUnpackedBytes,
    );
    $("#bytes").title = report.unpackedBytes.toLocaleString() + " 字节";
    $("#files").textContent =
      report.fileCount + " / " + report.maxFiles + " 个文件";
    $("#files").classList.toggle("bad", report.fileCount > report.maxFiles);
    $("#package-issues").replaceChildren();
    for (const issue of report.issues.slice(0, 6)) {
      const row = document.createElement("div");
      row.className = "pill";
      row.textContent =
        issue.code === "UNPACKED_SIZE_LIMIT"
          ? "解压体积超过上传上限"
          : issue.code === "FILE_COUNT_LIMIT"
            ? "文件数超过上传上限"
            : issue.code + " · " + issue.file;
      $("#package-issues").append(row);
    }
  } catch {
    if (sequence === checkSequence) $("#bytes").textContent = "包体检查未完成";
  }
}
addEventListener("message", (event) => {
  if (
    event.origin !== location.origin ||
    event.source !== frame.contentWindow ||
    !event.data?.enginePreview
  )
    return;
  const data = event.data;
  if (data.type === "error") {
    errors.push({
      message: String(data.message).slice(0, 800),
      file: String(data.file ?? "").replace(location.origin, ""),
      line: data.line,
    });
    if (errors.length > 50) errors.shift();
    renderErrors();
    $("#status").textContent = "发现运行问题，可展开记录查看";
  } else if (data.type === "document-ready" && !errors.length)
    $("#status").textContent =
      "页面已载入 · " + data.width + " × " + data.height;
  else if (data.type === "official-preview-loaded" && !errors.length)
    $("#status").textContent =
      "官方预览组件已载入 · " +
      geometry().appWidth +
      " × " +
      geometry().appHeight;
});
function chooseOrientation(orientation) {
  state.orientation = orientation;
  if (state.mode === "creator-preview" || state.mode === "official-preview")
    state.mode = "official-device";
  load();
}
$("#portrait").onclick = () => chooseOrientation("portrait");
$("#landscape").onclick = () => chooseOrientation("landscape");
$("#app").onchange = () => {
  state.app = $("#app").value;
  load();
};
$("#size").onchange = () => {
  state.size = $("#size").value;
  if (state.mode === "creator-preview" || state.mode === "official-preview")
    state.mode = "official-device";
  load();
};
$("#reload").onclick = load;
$("#check").onclick = checkPackage;
$("#show-errors").onclick = () => {
  $("#errors").hidden = !$("#errors").hidden;
  fit();
};
$("#clear-errors").onclick = clear;
load();
