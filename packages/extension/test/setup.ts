// jsdom gaps vs Chrome. Test-only; never bundled.
if (typeof window !== "undefined") {
  const g = globalThis as Record<string, unknown>;
  g.CSS ??= { escape: (s: string) => s.replace(/["\\]/g, "\\$&") };
  if (!("DataTransfer" in g)) {
    g.DataTransfer = class {
      private list: File[] = [];
      items = { add: (f: File) => this.list.push(f) };
      get files() {
        const l = [...this.list];
        return Object.assign(l, { item: (i: number) => l[i] ?? null });
      }
    };
    Object.defineProperty(HTMLInputElement.prototype, "files", {
      configurable: true,
      get(this: { _files?: unknown }) { return this._files ?? null; },
      set(this: { _files?: unknown }, v) { this._files = v; },
    });
  }
}
