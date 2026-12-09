import {
  OfficialPreviewPanel,
  officialValidation,
  fromEntries,
} from "/official-runtime/entry.js";
const params = new URLSearchParams(location.search),
  host = document.querySelector("#official-root");
// The site's pingback directive is analytics, not a preview dependency.
window.Vue.directive("pingback", {});
if (params.has("width")) {
  const width = Number(params.get("width")),
    height = Number(params.get("height"));
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 240 ||
    width > 2048 ||
    height < 240 ||
    height > 2048
  )
    throw Error("Invalid official component test dimensions");
  const style = document.createElement("style");
  style.textContent = `.app-preview-phone{width:${width}px!important;height:${height}px!important}`;
  document.head.append(style);
}
const messages = [];
const emit = (type, data) =>
  parent.postMessage({ enginePreview: true, type, ...data }, location.origin);
const plain = (value) => {
  const el = document.createElement("div");
  el.innerHTML = String(value ?? "");
  return el.textContent;
};
let session = null;
const vm = new window.Vue({
  data: { url: "", loading: true, errorMessage: "", title: "应用预览" },
  render(h) {
    return h(OfficialPreviewPanel, {
      props: {
        previewUrl: this.url,
        loading: this.loading,
        errorMessage: this.errorMessage,
        title: this.title,
        visible: true,
        refreshing: false,
      },
      on: {
        "preview-failed": (message) => fail(message),
        refresh: () => location.reload(),
      },
    });
  },
}).$mount(host);
function fail(message) {
  const text = plain(message);
  messages.push(text);
  vm.errorMessage = text;
  vm.loading = false;
  document.querySelector("#official-error").textContent = text;
  emit("error", { message: text, file: "official-preview" });
}
const validator = {
  ...officialValidation,
  $toast: { error: fail },
  $modal: {
    confirm: (options) => {
      fail(options.content);
      return Promise.resolve();
    },
  },
};
addEventListener(
  "error",
  (event) => {
    if (event.message)
      emit("error", {
        message: event.message,
        file: event.filename ?? "",
        line: event.lineno ?? null,
      });
  },
  true,
);
try {
  const manifest = await fetch("/api/official-runtime").then((r) => r.json());
  if (manifest.error) throw Error(manifest.error);
  const response = await fetch(
    "/api/preview-input?" +
      new URLSearchParams({ app: params.get("app") ?? "0" }),
  );
  if (!response.ok) throw Error((await response.json()).error);
  const file = new File([await response.arrayBuffer()], "preview.zip", {
    type: "application/zip",
  });
  if (!validator.validateZipMeta(file)) throw Error(messages.at(-1));
  const entries = await validator.validateZipContent(file);
  if (!entries) throw Error(messages.at(-1) || "官方ZIP校验未通过");
  session = await fromEntries(entries);
  vm.url = session.entryUrl + (params.get("entryQuery") ?? "");
  vm.loading = false;
  await vm.$nextTick();
  const frame = document.querySelector("iframe.app-preview-phone__iframe");
  frame.addEventListener("load", () =>
    emit("official-preview-loaded", {
      revision: manifest.revision,
      module: manifest.entry,
      sourceHashes: manifest.sources,
      zipSha256: response.headers.get("X-Preview-Sha256"),
    }),
  );
} catch (error) {
  if (!messages.includes(error.message)) fail(error.message);
}
addEventListener("beforeunload", () => session?.dispose());
