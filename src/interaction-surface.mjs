// Shared native browser gestures for the gameplay surface; artwork and control styling belong to the work.
export function bindInteractionSurface(
  root,
  { lockPageZoom = true, pauseOnRightClick = true } = {},
) {
  const doc = root.ownerDocument;
  const existing = lockPageZoom && doc?.querySelector('meta[name="viewport"]');
  const viewport =
    existing || (lockPageZoom && doc?.head ? doc.createElement("meta") : null);
  const content = viewport?.getAttribute("content");
  if (viewport) {
    const directives = (content ?? "")
      .split(",")
      .map((part) => part.trim())
      .filter(
        (part) => part && !/^(?:maximum-scale|user-scalable)\s*=/i.test(part),
      );
    const base = directives.length
      ? directives
      : ["width=device-width", "initial-scale=1"];
    viewport.name = "viewport";
    viewport.setAttribute(
      "content",
      [...base, "maximum-scale=1", "user-scalable=no"].join(", "),
    );
    if (!existing) doc.head.append(viewport);
  }
  const pageStyle = lockPageZoom && doc?.documentElement.style,
    previousTouchAction = pageStyle?.touchAction;
  if (pageStyle) pageStyle.touchAction = "manipulation";
  const marker = "data-engine-interaction-surface";
  const hadMarker = root.hasAttribute(marker);
  root.toggleAttribute(marker, true);
  const selectionStyle = doc.createElement("style");
  selectionStyle.textContent = `
  [${marker}], [${marker}] * {
   -webkit-user-select: none !important;
   user-select: none !important;
   -webkit-touch-callout: none !important;
  }
 `;
  doc.head.append(selectionStyle);
  const containsSelection = () => {
    const selection = doc.getSelection();
    return (
      selection?.rangeCount &&
      !selection.isCollapsed &&
      selection.getRangeAt(0).intersectsNode(root)
    );
  };
  const clearPageSelection = () => {
    if (containsSelection()) doc.getSelection().removeAllRanges();
  };
  const clearFieldSelection = (event) => {
    const field = event.target;
    if (
      typeof field.selectionStart !== "number" ||
      field.selectionStart === field.selectionEnd
    )
      return;
    const caret =
      field.selectionDirection === "backward"
        ? field.selectionStart
        : field.selectionEnd;
    field.setSelectionRange(caret, caret);
  };
  const block = (event) => {
    event.preventDefault();
    // An attached debugger can pause here once per secondary mouse click.
    if (
      pauseOnRightClick &&
      event.type === "contextmenu" &&
      event.button === 2 &&
      (!event.pointerType || event.pointerType === "mouse")
    ) {
      debugger;
    }
  };
  const blockClipboard = (event) => {
    if (event.composedPath().includes(root) || containsSelection())
      event.preventDefault();
  };
  const blockShortcut = (event) => {
    if (
      (event.ctrlKey || event.metaKey) &&
      ["a", "c", "x"].includes(event.key.toLowerCase())
    )
      event.preventDefault();
  };
  const blockedEvents = ["selectstart", "dragstart", "contextmenu"];
  for (const type of blockedEvents) root.addEventListener(type, block, true);
  root.addEventListener("select", clearFieldSelection, true);
  root.addEventListener("keydown", blockShortcut, true);
  doc.addEventListener("copy", blockClipboard, true);
  doc.addEventListener("cut", blockClipboard, true);
  doc.addEventListener("selectionchange", clearPageSelection);
  clearPageSelection();
  return {
    dispose() {
      for (const type of blockedEvents)
        root.removeEventListener(type, block, true);
      root.removeEventListener("select", clearFieldSelection, true);
      root.removeEventListener("keydown", blockShortcut, true);
      doc.removeEventListener("copy", blockClipboard, true);
      doc.removeEventListener("cut", blockClipboard, true);
      doc.removeEventListener("selectionchange", clearPageSelection);
      selectionStyle.remove();
      if (!hadMarker) root.removeAttribute(marker);
      if (viewport) {
        if (!existing) viewport.remove();
        else if (content == null) viewport.removeAttribute("content");
        else viewport.setAttribute("content", content);
      }
      if (pageStyle) pageStyle.touchAction = previousTouchAction;
    },
  };
}
