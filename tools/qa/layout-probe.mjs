// Serialized into the development browser only; never imported by a runtime.
export function inspectLayout(options = {}) {
  const findings = [],
    manual = [],
    limit = options.maxElements ?? 1600,
    viewport = { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
  const rect = (r) => ({
    left: r.left,
    top: r.top,
    right: r.right,
    bottom: r.bottom,
    width: r.width,
    height: r.height,
  });
  const label = (e) =>
    e.id
      ? "#" + e.id
      : e.tagName.toLowerCase() +
        (e.getAttribute("data-action")
          ? '[data-action="' + e.getAttribute("data-action") + '"]'
          : "");
  const visible = (e) => {
    const s = getComputedStyle(e),
      r = e.getBoundingClientRect();
    return (
      s.display !== "none" &&
      s.visibility !== "hidden" &&
      +s.opacity > 0 &&
      r.width > 0 &&
      r.height > 0
    );
  };
  const add = (code, severity, e, detail, extra = {}) =>
    findings.push({
      code,
      severity,
      detail,
      evidence: {
        target: label(e),
        rect: rect(e.getBoundingClientRect()),
        ...extra,
      },
    });
  const intersect = (a, b) => ({
    left: Math.max(a.left, b.left),
    top: Math.max(a.top, b.top),
    right: Math.min(a.right, b.right),
    bottom: Math.min(a.bottom, b.bottom),
  });
  const positioningParent = (element, style) =>
    ["absolute", "fixed"].includes(style.position)
      ? element.offsetParent
      : undefined;
  function controlClip(element, style, bounds) {
    let clip = intersect(viewport, bounds);
    let containingBlock = positioningParent(element, style);
    for (
      let parent = element.parentElement;
      parent && containingBlock !== null;
      parent = parent.parentElement
    ) {
      // A positioned element can escape overflow before its containing block.
      if (containingBlock && parent !== containingBlock) continue;
      const parentStyle = getComputedStyle(parent);
      const clipX = /^(hidden|clip|auto|scroll)$/.test(parentStyle.overflowX);
      const clipY = /^(hidden|clip|auto|scroll)$/.test(parentStyle.overflowY);
      if ((clipX || clipY) && parentStyle.display !== "inline") {
        const r = parent.getBoundingClientRect();
        const scaleX = parent.offsetWidth ? r.width / parent.offsetWidth : 1;
        const scaleY = parent.offsetHeight ? r.height / parent.offsetHeight : 1;
        const left = r.left + parent.clientLeft * scaleX,
          top = r.top + parent.clientTop * scaleY;
        clip = intersect(clip, {
          left: clipX ? left : viewport.left,
          right: clipX ? left + parent.clientWidth * scaleX : viewport.right,
          top: clipY ? top : viewport.top,
          bottom: clipY ? top + parent.clientHeight * scaleY : viewport.bottom,
        });
      }
      containingBlock = positioningParent(parent, parentStyle);
    }
    return clip;
  }
  const color = (s) => {
    const m = s.match(/^rgba?\(([^)]+)\)/);
    if (!m) return null;
    const a = m[1]
      .split(/[,\s/]+/)
      .filter(Boolean)
      .map(Number);
    return { rgb: a.slice(0, 3), a: a[3] ?? 1 };
  };
  const over = (fg, bg) => {
    const a = fg.a + bg.a * (1 - fg.a);
    return {
      a,
      rgb: fg.rgb.map((v, i) =>
        a ? (v * fg.a + bg.rgb[i] * bg.a * (1 - fg.a)) / a : 0,
      ),
    };
  };
  const luminance = (c) =>
    c
      .map((x) => x / 255)
      .map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4))
      .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
  let checked = 0;
  const scanRoot = options.rootSelector
    ? document.querySelector(options.rootSelector)
    : document.body;
  if (!scanRoot)
    return {
      checked: 0,
      findings: [
        {
          code: "LAYOUT_ROOT_MISSING",
          severity: "error",
          detail: "Declared layout root is missing",
          evidence: { selector: options.rootSelector },
        },
      ],
      manual: [],
      canvases: [],
    };
  const candidates = [scanRoot, ...scanRoot.querySelectorAll("*")].filter(
    (e) =>
      !e.closest("[inert],[aria-hidden=true]") &&
      !["SCRIPT", "STYLE", "NOSCRIPT", "OPTION"].includes(e.tagName) &&
      visible(e),
  );
  for (const e of candidates.slice(0, limit)) {
    checked++;
    const s = getComputedStyle(e),
      r = e.getBoundingClientRect(),
      text = [...e.childNodes]
        .filter((n) => n.nodeType === Node.TEXT_NODE && n.textContent.trim())
        .map((n) => n.textContent)
        .join(" ")
        .trim(),
      isControl = e.matches(
        "button,a[href],input,textarea,select,[role=button]",
      );
    if (isControl && r.bottom > 0 && r.top < innerHeight) {
      if (r.left < -0.5 || r.right > innerWidth + 0.5)
        add(
          "CONTROL_OFFSCREEN",
          "error",
          e,
          "Interactive control extends beyond viewport",
        );
      const clip = controlClip(e, s, r),
        width = clip.right - clip.left,
        height = clip.bottom - clip.top;
      if (
        !e.disabled &&
        s.pointerEvents !== "none" &&
        width > 0 &&
        height > 0
      ) {
        const hit = [
          [0.5, 0.5],
          [0.2, 0.3],
          [0.8, 0.3],
          [0.2, 0.7],
          [0.8, 0.7],
        ].some(([x, y]) => {
          const top = document.elementFromPoint(
            clip.left + width * x,
            clip.top + height * y,
          );
          return top === e || e.contains(top);
        });
        if (!hit)
          add(
            "CONTROL_OCCLUDED",
            "error",
            e,
            "No sampled interactive point reaches this control",
          );
      }
      if (
        (r.width < 40 || r.height < 40) &&
        !e.matches("input[type=checkbox],input[type=radio]")
      )
        add(
          "SMALL_TOUCH_TARGET",
          "review",
          e,
          "Touch target is below the project review threshold",
        );
    }
    if (!text || e.closest("svg,canvas")) continue;
    // Deliberately visually-hidden live announcements are not clipped player UI.
    if (
      r.width <= 1 &&
      r.height <= 1 &&
      s.position === "absolute" &&
      (s.clip !== "auto" ||
        s.clipPath !== "none" ||
        e.matches("[aria-live],[role=status],[role=alert]"))
    )
      continue;
    const range = document.createRange();
    range.selectNodeContents(e);
    const boxes = [...range.getClientRects()].filter(
      (b) => b.width && b.height,
    );
    let clip = { ...viewport },
      hasScroll = false;
    for (let parent = e; parent; parent = parent.parentElement) {
      const ps = getComputedStyle(parent),
        pr = parent.getBoundingClientRect();
      if (
        /auto|scroll/.test(ps.overflowY) &&
        parent.scrollHeight > parent.clientHeight + 1
      )
        hasScroll = true;
      if (/hidden|clip|auto|scroll/.test(ps.overflowX))
        clip = {
          ...clip,
          left: Math.max(clip.left, pr.left),
          right: Math.min(clip.right, pr.right),
        };
      if (/hidden|clip|auto|scroll/.test(ps.overflowY))
        clip = {
          ...clip,
          top: Math.max(clip.top, pr.top),
          bottom: Math.min(clip.bottom, pr.bottom),
        };
    }
    const outside = boxes.filter(
      (b) =>
        b.left < clip.left - 2 ||
        b.right > clip.right + 2 ||
        b.top < clip.top - 2 ||
        b.bottom > clip.bottom + 2,
    );
    if (outside.length && !hasScroll)
      add("TEXT_CLIPPED", "error", e, "Text bounds exceed a clipping region", {
        text: text.slice(0, 160),
        textRects: outside.slice(0, 6).map(rect),
      });
    if (
      isControl &&
      (e.scrollWidth > e.clientWidth + 2 ||
        e.scrollHeight > e.clientHeight + 2) &&
      s.textOverflow !== "ellipsis"
    )
      add(
        "CONTROL_TEXT_OVERFLOW",
        "error",
        e,
        "Text overflows control content box",
        { text: text.slice(0, 160) },
      );
    if (
      text.length > 180 &&
      boxes.length > 4 &&
      s.lineHeight !== "normal" &&
      parseFloat(s.lineHeight) < parseFloat(s.fontSize) * 1.2
    )
      add("DENSE_TEXT", "review", e, "Long text has tight line spacing", {
        characters: text.length,
        lineHeight: s.lineHeight,
      });
    if (text.length > 360 && !e.querySelector("p,li,br,h1,h2,h3"))
      add(
        "UNSTRUCTURED_TEXT",
        "review",
        e,
        "Long block has no paragraph/list structure",
        { characters: text.length },
      );
    let bg = { rgb: [255, 255, 255], a: 1 },
      unknown = false;
    const layers = [];
    for (let p = e; p; p = p.parentElement) {
      const ps = getComputedStyle(p);
      if (
        ps.backgroundImage !== "none" ||
        ps.borderImageSource !== "none" ||
        ps.filter !== "none" ||
        ps.mixBlendMode !== "normal" ||
        +ps.opacity < 1
      )
        unknown = true;
      for (const pseudo of ["::before", "::after"]) {
        const generated = getComputedStyle(p, pseudo);
        if (
          !["none", "normal", ""].includes(generated.content) &&
          (generated.backgroundImage !== "none" ||
            generated.borderImageSource !== "none" ||
            (color(generated.backgroundColor)?.a ?? 0) > 0)
        )
          unknown = true;
      }
      const c = color(ps.backgroundColor);
      if (c) layers.push(c);
    }
    for (const layer of layers.reverse()) bg = over(layer, bg);
    const fg = color(s.color);
    if (unknown || !fg) {
      manual.push({
        target: label(e),
        reason: "Non-solid compositing needs screenshot/pixel review",
      });
      continue;
    }
    const actual = over(fg, bg),
      l1 = luminance(actual.rgb),
      l2 = luminance(bg.rgb),
      ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05),
      large =
        parseFloat(s.fontSize) >= 24 ||
        (parseFloat(s.fontSize) >= 18.66 && parseInt(s.fontWeight) >= 700),
      minimum = large ? 3 : 4.5;
    if (ratio < minimum)
      add(
        "TEXT_LOW_CONTRAST",
        "review",
        e,
        "Solid text/background contrast below configured readability threshold",
        {
          ratio: +ratio.toFixed(2),
          minimum,
          text: text.slice(0, 120),
          foreground: s.color,
          background: bg.rgb,
        },
      );
  }
  for (const selector of options.panelSelectors ?? []) {
    for (const panel of document.querySelectorAll(selector)) {
      if (!visible(panel)) continue;
      const p = panel.getBoundingClientRect(),
        textRects = [];
      const walker = document.createTreeWalker(panel, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const n = walker.currentNode;
        if (!n.textContent.trim() || !visible(n.parentElement)) continue;
        const range = document.createRange();
        range.selectNode(n);
        for (const b of range.getClientRects()) textRects.push(b);
      }
      let total = 0,
        filled = 0;
      for (let y = 0.05; y < 1; y += 0.1)
        for (let x = 0.05; x < 1; x += 0.1) {
          total++;
          const px = p.left + p.width * x,
            py = p.top + p.height * y;
          if (
            textRects.some(
              (b) =>
                px >= b.left && px <= b.right && py >= b.top && py <= b.bottom,
            )
          )
            filled++;
        }
      if (
        p.width * p.height > innerWidth * innerHeight * 0.25 &&
        filled / total < 0.08
      )
        add(
          "PANEL_LOW_CONTENT",
          "review",
          panel,
          "Declared text panel has large unused area; artwork and intentional whitespace require review",
          { textOccupancy: filled / total },
        );
    }
  }
  const canvases = [...document.querySelectorAll("canvas")]
    .filter(visible)
    .map((c) => ({ target: label(c), width: c.width, height: c.height }));
  return {
    checked,
    candidateCount: candidates.length,
    truncated: candidates.length > limit,
    findings,
    manual: manual.slice(0, 100),
    canvases,
    canvasCoverage: canvases.length
      ? "Requires project semantic bounds or separate screenshot review; DOM scan is not full Canvas validation"
      : "none",
  };
}
