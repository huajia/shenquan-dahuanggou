// Public runtime capabilities only; no account IDs or high-entropy device queries.
export function engineProfile({
  navigator: nav = globalThis.navigator,
  scope = globalThis,
  canvas,
} = {}) {
  const ua = nav?.userAgent || "",
    chrome = ua.match(/(?:Chrome|CriOS)\/(\d+(?:\.\d+){0,3})/),
    webkit = ua.match(/AppleWebKit\/(\d+(?:\.\d+){0,2})/),
    ios = ua.match(/(?:CPU(?: iPhone)? OS|iPhone OS) (\d+(?:_\d+){0,2})/),
    android = ua.match(/Android (\d+(?:\.\d+)?)/),
    isIPad =
      /iPad/.test(ua) ||
      (/Macintosh/.test(ua) && (nav?.maxTouchPoints || 0) > 1),
    audio = scope.document?.createElement("audio");
  const flags = {
    pointerEvents: typeof scope.PointerEvent === "function",
    resizeObserver: typeof scope.ResizeObserver === "function",
    compressionStream: typeof scope.CompressionStream === "function",
    secureCrypto: !!scope.crypto?.subtle,
    roundRect:
      typeof scope.CanvasRenderingContext2D?.prototype?.roundRect ===
      "function",
    mediaRecorder: typeof scope.MediaRecorder === "function",
    mp4Recorder: !!scope.MediaRecorder?.isTypeSupported?.("video/mp4"),
    aacPlayback: !!audio?.canPlayType('audio/mp4; codecs="mp4a.40.2"'),
    mp3Playback: !!audio?.canPlayType("audio/mpeg"),
  };
  return {
    family: chrome ? "Chromium" : webkit ? "WebKit" : "unknown",
    version: chrome?.[1] || webkit?.[1] || "unknown",
    versionSource: "user-agent-not-native-proof",
    platform: isIPad ? "iPad" : ios ? "iOS" : android ? "Android" : "other",
    osVersion: ios?.[1]?.replaceAll("_", ".") || android?.[1] || "unknown",
    devicePixelRatio: Math.min(Number(scope.devicePixelRatio) || 1, 10),
    canvasPixels: { width: canvas?.width || 0, height: canvas?.height || 0 },
    flags,
  };
}
