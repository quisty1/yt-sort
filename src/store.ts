import type { Options } from "./core.ts";
export const defaults = {
  min: 0,
  max: 0,
  desc: false,
  fixed: false,
  unknownFixed: false,
  lang: "auto",
  reload: true,
  mode: "full",
  batch: 40,
  delay: 400,
};
export type Settings = typeof defaults;
export type Snapshot = {
  at: number;
  keys: string[];
  operation: string;
  range: string;
};
export function options(s: Settings): Options {
  return { ...s, min: s.min * 60, max: s.max ? s.max * 60 : Infinity };
}
const prefix = "yt-sort:";
const store = globalThis.chrome?.storage?.local;
async function get<T>(key: string, fallback: T): Promise<T> {
  const k = prefix + key;
  const v = store
    ? (await store.get(k))[k]
    : JSON.parse(localStorage.getItem(k) || "null");
  return v ?? fallback;
}
async function put(key: string, value: unknown) {
  const k = prefix + key;
  if (store) await store.set({ [k]: value });
  else localStorage.setItem(k, JSON.stringify(value));
}
export async function clear() {
  if (store) await store.clear();
  else
    for (const k of Object.keys(localStorage))
      if (k.startsWith(prefix)) localStorage.removeItem(k);
  localStorage.removeItem("ytsort.settings");
  sessionStorage.removeItem("ytsort:log");
  sessionStorage.removeItem("yt-sort:log");
  sessionStorage.removeItem("yt-sort:result");
}
export async function load(id: string) {
  const local = await get<Settings | null>("prefs:" + id, null);
  const global = await get<Settings | null>("global", null);
  let legacy = {};
  if (!global && !local) {
    try {
      const old = JSON.parse(localStorage.getItem("ytsort.settings") || "null");
      if (old)
        legacy = {
          desc: old.sortMode === "desc",
          min: old.filterEnabled ? Math.floor(old.filterMinSec / 60) || 0 : 0,
          max: old.filterEnabled ? Math.floor(old.filterMaxSec / 60) || 0 : 0,
          reload: old.reloadAfterSort !== false,
        };
    } catch {}
  }
  const s = { ...defaults, ...legacy, ...global, ...local };
  if (!Number.isInteger(s.batch) || s.batch < 1 || s.batch > 100)
    s.batch = defaults.batch;
  if (!Number.isInteger(s.delay) || s.delay < 100 || s.delay > 5000)
    s.delay = defaults.delay;
  if (!Number.isInteger(s.min) || s.min < 0 || s.min > 6000) s.min = 0;
  if (!Number.isInteger(s.max) || s.max < 0 || s.max > 6000) s.max = 0;
  if (s.max && s.min > s.max) [s.min, s.max] = [s.max, s.min];
  return { s, local: !!local };
}
export async function save(id: string, s: Settings, local: boolean) {
  if (!local) await put("global", s);
  await put("prefs:" + id, local ? s : null);
}
export async function historyFor(id: string) {
  const key = "history:" + id;
  const all = await get<Snapshot[]>(key, []);
  const recent = all.filter((v) => Date.now() - v.at < 30 * 86400000);
  if (recent.length !== all.length) await put(key, recent);
  return recent;
}
export async function backup(id: string, item: Snapshot) {
  const key = "history:" + id;
  const all = await historyFor(id);
  await put(key, [item, ...all].slice(0, 5));
  const saved = (await historyFor(id))[0];
  if (
    saved?.at !== item.at ||
    JSON.stringify(saved.keys) !== JSON.stringify(item.keys)
  )
    throw Error("storage");
}
