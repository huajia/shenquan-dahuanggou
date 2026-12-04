// Optional layout safety only: no theme, class name, stylesheet or product selector.
// The caller must select its own panels and specify any artwork inset.
export function bindArtPanels(root, { selector, inset } = {}) {
  if (!selector) throw Error("Project panel selector is required");
  const changes = [],
    apply = (element, styles) => {
      changes.push([element, element.getAttribute("style")]);
      Object.assign(element.style, styles);
    };
  for (const p of root.querySelectorAll(selector)) {
    apply(p, {
      boxSizing: "border-box",
      maxWidth: "calc(100vw - 24px)",
      maxHeight:
        "calc(100dvh - 32px - env(safe-area-inset-top) - env(safe-area-inset-bottom))",
      overflow: "auto",
      overflowWrap: "anywhere",
      whiteSpace: "normal",
      transform: "none",
    });
    if (inset) p.style.setProperty("padding", inset, "important");
    for (const b of p.querySelectorAll("button"))
      apply(b, {
        boxSizing: "border-box",
        minHeight: "44px",
        whiteSpace: "normal",
        overflowWrap: "anywhere",
        lineHeight: "1.35",
        flexShrink: "0",
      });
    for (const input of p.querySelectorAll("input,textarea"))
      apply(input, { maxWidth: "100%", boxSizing: "border-box" });
  }
  return {
    dispose() {
      for (const [element, old] of changes) {
        if (old === null) element.removeAttribute("style");
        else element.setAttribute("style", old);
      }
    },
  };
}
