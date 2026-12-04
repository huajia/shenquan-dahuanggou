export class SceneScope {
  constructor() {
    this.stack = [];
    this.disposed = false;
  }
  own(cleanup) {
    if (this.disposed) throw Error("Scope disposed");
    this.stack.push(cleanup);
    return cleanup;
  }
  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    const errors = [];
    for (const fn of this.stack.reverse())
      try {
        fn();
      } catch (e) {
        errors.push(e);
      }
    this.stack = [];
    if (errors.length) throw new AggregateError(errors, "Scene cleanup failed");
  }
}
