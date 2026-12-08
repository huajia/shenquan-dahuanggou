export type Point2D = { x: number; y: number };
export type Matrix2D = [number, number, number, number, number, number];
export interface Scope {
  own(cleanup: () => void): unknown;
}
export interface Plugin {
  id: string;
  apiVersion?: 1;
  requires?: string[];
  provides?: string[];
  install(context: Record<string, unknown>, scope: Scope): void | (() => void);
  register(registry: PluginRegistry): void;
  uninstall?(): void;
  verify?(harness: unknown): unknown;
}
export class PluginRegistry {
  constructor(options?: {
    engineVersion?: string;
    context?: Record<string, unknown>;
  });
  install(plugin: Plugin): () => boolean;
  provide<T>(id: string, capability: string, value: T): T;
  get<T = unknown>(capability: string): T | undefined;
  uninstall(id: string): boolean;
  verify(harness: unknown): Promise<unknown[]>;
  dispose(): void;
}
export class SceneScope implements Scope {
  own(cleanup: () => void): () => void;
  dispose(): void;
}
export interface ResourceLease<T> {
  ready: Promise<T>;
  release(): boolean;
  readonly active: boolean;
}
export class ResourcePool<T = unknown, K = string> {
  constructor(options: {
    load: (key: K, options: { signal: AbortSignal }) => T | Promise<T>;
    destroy?: (value: T, key: K) => void;
    onError?: (error: unknown, key: K) => void;
  });
  acquire(key: K, options?: { signal?: AbortSignal }): ResourceLease<T>;
  snapshot(): { key: K; refs: number; ready: boolean }[];
  dispose(): void;
}
export interface FramePolicy {
  fps?: number;
  animated?: boolean;
  covered?: boolean;
  idleMs?: number;
}
export class FrameHost {
  constructor(options?: {
    update?: (time: number) => void;
    draw?: (time: number) => void;
    policy?: () => FramePolicy;
    request?: (callback: FrameRequestCallback) => number;
    cancel?: (id: number) => void;
    onError?: (phase: string, error: unknown) => void;
  });
  start(): void;
  stop(): void;
  invalidate(): void;
  dispose(): void;
  snapshot(): Record<string, unknown>;
}
export function withCanvasState<T>(
  ctx: CanvasRenderingContext2D,
  draw: () => T,
): T;
export class ResourcePipeline {
  constructor(options?: {
    concurrency?: number;
    backgroundConcurrency?: number;
    onChange?: () => void;
  });
  define<T>(
    id: string,
    run: (options: { signal: AbortSignal }) => T | Promise<T>,
  ): unknown;
  ensure<T = unknown>(
    id: string,
    options?: { priority?: number; signal?: AbortSignal; retry?: boolean },
  ): Promise<T>;
  release(id: string): boolean;
  dispose(): void;
  snapshot(): Record<string, unknown>;
}
export class AssetLoadError extends Error {
  url?: string;
  attempts?: number;
}
export class AssetLoader {
  constructor(options?: Record<string, unknown>);
  loadImage(
    url: string,
    options?: Record<string, unknown>,
  ): Promise<HTMLImageElement>;
  clear(url: string): void;
  dispose(): void;
}
export class PriorityImages {
  constructor(
    loader: AssetLoader,
    pipeline: ResourcePipeline,
    options?: { priority?: number },
  );
  loadImage(
    url: string,
    options?: Record<string, unknown>,
  ): Promise<HTMLImageElement>;
}
export function createStageLoader(options?: Record<string, unknown>): {
  stage(options: { current?: string[]; next?: string[]; retry?: boolean }): {
    currentReady: Promise<unknown[]>;
    nextReady: Promise<PromiseSettledResult<unknown>[]>;
  };
  get(file: string): unknown;
  retry(): unknown;
  dispose(): void;
};
export class Autosave<T = unknown> {
  constructor(options: {
    storage: {
      get(key: string): Promise<string>;
      set(key: string, value: string): Promise<unknown>;
    };
    key: string;
    initial?: T;
    schema?: number;
    validate?: (value: T) => boolean;
    [key: string]: unknown;
  });
  load(): Promise<T | null>;
  change(value: T, options?: { immediate?: boolean }): Promise<boolean>;
  flush(): Promise<boolean>;
  snapshot(): Record<string, unknown>;
  dispose(): void;
}
export interface RigSample {
  world: Map<string, Matrix2D>;
  sockets: Record<string, Point2D & { matrix: Matrix2D }>;
  clamped: string[];
}
export function createRig2D(definition: {
  bones: {
    id: string;
    parent?: string | null;
    bind: [number, number];
    limits?: [number, number];
  }[];
  sockets?: { id: string; bone: string; offset: [number, number] }[];
}): {
  sample(options?: {
    position?: Point2D;
    scale?: number;
    pose?: Record<string, { angle?: number; x?: number; y?: number }>;
  }): RigSample;
};
export function solveTwoLink(options: {
  root: Point2D;
  target: Point2D;
  lengthA: number;
  lengthB: number;
  bend?: number;
}): { joint: Point2D; end: Point2D; reachable: boolean; error: number };
export class FootPlant {
  update(options: { supporting: boolean; worldPoint: Point2D }): Point2D;
  reset(): void;
}
export function paintBitmapRig(
  ctx: CanvasRenderingContext2D,
  sample: RigSample,
  layers: {
    bone: string;
    image: CanvasImageSource;
    x: number;
    y: number;
    width: number;
    height: number;
  }[],
): void;
export function pixiRendererPlugin(options: {
  renderer: {
    canvas: HTMLCanvasElement;
    render(options: { container: unknown }): void;
    resize(width: number, height: number, resolution?: number): void;
    destroy(removeCanvas?: boolean): void;
  };
  stage: unknown;
  ownsRenderer?: boolean;
}): Plugin;
export class CooperativeTask {
  constructor(
    loadRuntime: () => Promise<
      (host: {
        cooperative: true;
        postMessage(value: unknown, transfer?: Transferable[]): void;
        setMessageHandler(handler: (event: MessageEvent) => void): void;
        setTimeout: typeof setTimeout;
        clearTimeout: typeof clearTimeout;
        createCanvas(
          width: number,
          height: number,
        ): HTMLCanvasElement | OffscreenCanvas;
      }) => void | (() => void)
    >,
    options?: {
      Channel?: typeof MessageChannel;
      changed?: (mode: string) => void;
    },
  );
  readonly ready: Promise<void>;
  mode: string;
  onmessage: ((event: MessageEvent) => void) | null;
  onerror: ((error: unknown) => void) | null;
  postMessage(value: unknown, transfer?: Transferable[]): void;
  terminate(): void;
}
export const resourcePoolPlugin: Plugin;
export const rig2DPlugin: Plugin;
export const rigbySvgPlugin: Plugin;
export function bindRigbySprite(
  snapshot: unknown,
  vectorArt: unknown,
): {
  art: unknown;
  sample(clip: string | null, time: number): void;
  bones(): unknown[];
  clips: { name: string; duration: number }[];
};
export function createRenderSurface(options?: Record<string, unknown>): {
  canvas: HTMLCanvasElement;
  renderer: unknown;
  backend: string;
  fallbackReason: string | null;
};
export function bindBuiltInInput(
  input: HTMLInputElement | HTMLTextAreaElement,
  host: HTMLElement,
  options?: Record<string, unknown>,
): { dispose(): void; [key: string]: unknown };
export function bindTopInputWindow(
  element: HTMLElement,
  options?: Record<string, unknown>,
): { dispose(): void; [key: string]: unknown };

export interface ReleaseDescriptor {
  schema: 1;
  project: string;
  buildId: string;
  version: string;
  entry: string;
  entryBytes: number;
  entrySha256: string;
  stylesheet?: string;
  stylesheetBytes?: number;
  stylesheetSha256?: string;
  resources?: { file: string; bytes: number; sha256: string }[];
}
export interface ReleaseState {
  status: "current" | "available" | "waiting" | "reloading" | "disposed";
  current: string;
  available: ReleaseDescriptor | null;
  requested: boolean;
  error: string | null;
}
export function validRelease(value: unknown, project: string): boolean;
export function createReleaseMonitor(options: {
  project: string;
  buildId: string;
  url?: string;
  baseURL?: string;
  fetcher?: typeof fetch;
  environment?: unknown;
  intervalMs?: number;
  timeoutMs?: number;
  canReload?: () => boolean;
  beforeReload?: (next: ReleaseDescriptor) => unknown | Promise<unknown>;
  reload?: (url: string) => void;
  onChange?: (state: ReleaseState) => void;
}): {
  start(): void;
  check(): Promise<ReleaseState>;
  requestReload(): Promise<boolean>;
  safePoint(): Promise<boolean>;
  snapshot(): ReleaseState;
  dispose(): void;
};
export function configureAssetRevisions(
  files: Record<string, string>,
  options: { baseURL?: string; revision: string },
): () => void;
export function resolveAssetURL(value: string): string;
export type DataDecryptor = (
  key: Uint8Array,
  nonce: Uint8Array,
  ciphertext: Uint8Array,
  additionalData: Uint8Array,
) => Uint8Array;
export function openTextTable(
  packet: string,
  decrypt: DataDecryptor,
): readonly string[];
export function openAudioPacket(
  packet: string,
  decrypt: DataDecryptor,
): Uint8Array;
export function createProtectedAudio(
  source: string | { url: string },
  decrypt: DataDecryptor,
  metadata: { format: "mp3" | "m4a" | "wav"; bytes: number },
): {
  readonly format: "mp3" | "m4a" | "wav";
  readonly bytes: number;
  readonly protectedAudio: true;
  loadBytes(options?: {
    fetcher?: typeof fetch;
    signal?: AbortSignal;
    cache?: RequestCache;
  }): Promise<ArrayBuffer>;
};

export function runCooperativeSteps(
  iterator: Iterator<unknown>,
  options?: {
    signal?: AbortSignal;
    budgetMs?: number;
    maxSteps?: number;
    document?: Document;
    now?: () => number;
  },
): Promise<void>;
export function createRasterImage(
  canvas: HTMLCanvasElement,
  options?: { changed?: () => void; createBitmap?: typeof createImageBitmap },
): {
  image: HTMLCanvasElement | ImageBitmap;
  pending: boolean;
  native: boolean;
  disposed: boolean;
  dispose(): void;
};
export function createClassicModule<T extends object>(options: {
  url: string;
  document?: Document;
  timeoutMs?: number;
  autoRetry?: boolean;
  retryDelays?: number[];
}): {
  load(options?: { signal?: AbortSignal; priority?: number }): Promise<T>;
  snapshot(): unknown;
  dispose(): void;
};
export function publishClassicModule(
  value: object,
  document?: Document,
): boolean;

export class AdaptiveQuality {
  constructor(options?: {
    levels?: { id: string; detail: number }[];
    initialLevel?: string;
    windowMs?: number;
    minSamples?: number;
    downCooldownMs?: number;
    upCooldownMs?: number;
    recoveryWindows?: number;
    smoothingMs?: number;
    maxGapMs?: number;
  });
  resetSampling(): void;
  setMode(mode: string): ReturnType<AdaptiveQuality["snapshot"]>;
  observe(frame: {
    now: number;
    cpuMs: number;
    active?: boolean;
    targetFps?: number;
  }): ReturnType<AdaptiveQuality["snapshot"]>;
  snapshot(): {
    mode: string;
    level: number;
    id: string;
    detail: number;
    targetDetail: number;
    changes: number;
    reason: string;
    lastWindow: unknown;
  };
}
export const resourceRetryDelays: readonly number[];
export function waitForResourceRetry(
  ms: number,
  options?: {
    signal?: AbortSignal;
    environment?: typeof globalThis;
    document?: Document;
  },
): Promise<void>;
export function retryResource<T>(
  read: (options: { signal?: AbortSignal; attempt: number }) => Promise<T>,
  options?: {
    signal?: AbortSignal;
    delays?: readonly number[];
    onFailure?: (error: unknown, attempt: number) => void;
    environment?: typeof globalThis;
    document?: Document;
  },
): Promise<T>;
