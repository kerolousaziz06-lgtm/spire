// A Map-backed localStorage on a minimal `window`, installed before
// src/lib/persist.ts is first imported, so the real persistence path
// (versioned envelope, try/catch, reviver) can be exercised under Node.
// Imported for its side effect only, and first.
class MemoryStorage {
  private m = new Map<string, string>();
  get length() { return this.m.size; }
  key(i: number) { return [...this.m.keys()][i] ?? null; }
  getItem(k: string) { return this.m.has(k) ? (this.m.get(k) as string) : null; }
  setItem(k: string, v: string) { this.m.set(k, String(v)); }
  removeItem(k: string) { this.m.delete(k); }
  clear() { this.m.clear(); }
}
const g = globalThis as unknown as { window?: { localStorage: MemoryStorage } };
if (!g.window) g.window = { localStorage: new MemoryStorage() };
export const fakeStorage = g.window.localStorage;
