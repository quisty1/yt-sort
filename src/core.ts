export type Video = {
  key: string;
  id: string;
  title: string;
  channel: string;
  seconds: number | null;
  reason: string;
};
export type Options = {
  desc: boolean;
  min: number;
  max: number;
  fixed: boolean;
  unknownFixed: boolean;
};
export const ids = (a: Video[]) => a.map((x) => x.key);
export const same = (a: string[], b: string[]) =>
  a.length === b.length && a.every((v, i) => v === b[i]);
export function complete(a: Video[], reported: number | null) {
  const keys = new Set(ids(a));
  return (
    (reported === null || a.length === reported) &&
    keys.size === a.length &&
    !keys.has("")
  );
}
export function classify(
  r: { isPlayable?: boolean; unplayableText?: unknown },
  title: string,
) {
  if (r.isPlayable === true) return "";
  if (r.isPlayable !== false && !r.unplayableText) return "";
  if (
    r.isPlayable === false &&
    /^\[?(deleted video|видео удалено|удаленное видео|удалённое видео)\]?$/i.test(
      title,
    )
  )
    return "deleted";
  if (
    /private video|приватное видео|личное видео|доступ ограничен/i.test(title)
  )
    return "private";
  return "unavailable";
}
export function parseCount(s: string) {
  const match = s.match(
    /(\d[\d.,\s]*)\s*(?:videos?\b|видео|ролик(?:ов|а)?|vidéos?)/i,
  );
  return match ? Number(match[1].replace(/\D/g, "")) : null;
}
export function eligible(v: Video, o: Options) {
  return (
    !v.reason && v.seconds !== null && v.seconds >= o.min && v.seconds <= o.max
  );
}
export function order(a: Video[], o: Options) {
  const selected = a
    .filter((v) => eligible(v, o))
    .sort((a, b) => (a.seconds! - b.seconds!) * (o.desc ? -1 : 1));
  const fixed = (v: Video) =>
    !eligible(v, o) &&
    (v.seconds === null || v.reason ? o.unknownFixed : o.fixed);
  const queue = selected.concat(a.filter((v) => !eligible(v, o) && !fixed(v)));
  let i = 0;
  return a.map((v) => (fixed(v) ? v : queue[i++]));
}
// Keep new entries in their current slots. Never recreate deleted entries.
export function restore(a: Video[], keys: string[]) {
  const map = new Map(a.map((v) => [v.key, v]));
  const queue = keys.flatMap((k) => map.get(k) ?? []);
  const known = new Set(keys);
  let i = 0;
  return a.map((v) => (known.has(v.key) ? queue[i++] : v));
}
export type Action = {
  action: "ACTION_MOVE_VIDEO_AFTER" | "ACTION_REMOVE_VIDEO";
  setVideoId: string;
  movedSetVideoIdPredecessor?: string;
};
// A longest increasing subsequence in target coordinates stays in place.
// Insert every other entry after its already positioned predecessor.
export function moves(before: string[], target: string[]): Action[] {
  const index = new Map(before.map((k, i) => [k, i]));
  if (
    index.size !== before.length ||
    before.length !== target.length ||
    new Set(target).size !== before.length ||
    target.some((k) => !index.has(k))
  )
    throw Error("changed");
  const seq = target.map((k) => index.get(k)!);
  const tails: number[] = [],
    prev: number[] = [];
  seq.forEach((x, i) => {
    let l = 0,
      r = tails.length;
    while (l < r) {
      const m = (l + r) >> 1;
      if (seq[tails[m]] < x) l = m + 1;
      else r = m;
    }
    prev[i] = tails[l - 1] ?? -1;
    tails[l] = i;
  });
  const keep = new Set<number>();
  for (let i = tails.at(-1) ?? -1; i >= 0; i = prev[i]) keep.add(i);
  return target.flatMap((k, i) =>
    keep.has(i)
      ? []
      : [
          {
            action: "ACTION_MOVE_VIDEO_AFTER",
            setVideoId: k,
            ...(i ? { movedSetVideoIdPredecessor: target[i - 1] } : {}),
          },
        ],
  );
}
export function duplicates(a: Video[]) {
  const seen = new Set<string>(),
    out = new Set<string>();
  for (const v of a)
    if (v.id && !v.reason) {
      if (seen.has(v.id)) out.add(v.id);
      seen.add(v.id);
    }
  return a.filter((v) => out.has(v.id) && !v.reason);
}
export function stats(a: Video[]) {
  const times = a
    .flatMap((v) => (v.reason || v.seconds === null ? [] : [v.seconds]))
    .sort((x, y) => x - y);
  const n = times.length,
    total = times.reduce((x, y) => x + y, 0);
  const bins = [0, 0, 0, 0, 0];
  for (const t of times)
    bins[t < 300 ? 0 : t < 900 ? 1 : t < 1800 ? 2 : t < 3600 ? 3 : 4]++;
  return {
    n,
    total,
    avg: n ? Math.round(total / n) : 0,
    median: n ? Math.round((times[(n - 1) >> 1] + times[n >> 1]) / 2) : 0,
    min: times[0],
    max: times.at(-1),
    bins,
  };
}
export function clock(s: number) {
  return [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60]
    .map((n) => String(n).padStart(2, "0"))
    .join(":");
}
export function serialize(a: Video[], format: string, list: string) {
  const date = new Date().toISOString();
  const rows = a.map((v, i) => ({
    ...v,
    position: i + 1,
    url: v.id
      ? "https://www.youtube.com/watch?v=" + encodeURIComponent(v.id)
      : "",
  }));
  if (format === "json") return JSON.stringify({ list, date, rows }, null, 2);
  if (format === "csv") {
    const cell = (x: unknown) => {
      let s = String(x ?? "");
      if (/^[\s\uFEFF]*[=+@-]|^[\t\r\n]/.test(s)) s = "'" + s;
      return '"' + s.replaceAll('"', '""') + '"';
    };
    return (
      "\uFEFFPosition,Title,Channel,Duration,Seconds,URL,Availability,Reason,Exported\r\n" +
      rows
        .map((v) =>
          [
            v.position,
            v.title,
            v.channel,
            v.seconds === null ? "" : clock(v.seconds),
            v.seconds,
            v.url,
            v.reason ? "unavailable" : "available",
            v.reason,
            date,
          ]
            .map(cell)
            .join(","),
        )
        .join("\r\n")
    );
  }
  return rows
    .map((v) =>
      format === "txt"
        ? v.url
        : format === "md"
          ? "- [" +
            v.title.replace(/[\\[\]<>]/g, "\\$&").replace(/[\r\n]/g, " ") +
            "](" +
            v.url +
            ")"
          : v.title + " " + v.url,
    )
    .join("\n");
}
