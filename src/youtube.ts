async function sapisidHash() {
  const get = (n: string) =>
    (
      document.cookie.split("; ").find((c) => c.startsWith(n + "=")) || ""
    ).split("=")[1];
  const sapisid =
    get("SAPISID") || get("__Secure-3PAPISID") || get("__Secure-1PAPISID");
  if (!sapisid) return null;
  const t = Math.floor(Date.now() / 1000);
  const origin = "https://www.youtube.com";
  const buf = await crypto.subtle.digest(
    "SHA-1",
    new TextEncoder().encode(`${t} ${sapisid} ${origin}`),
  );
  const hex = [...new Uint8Array(buf)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return `SAPISIDHASH ${t}_${hex}`;
}
import {
  classify,
  complete,
  parseCount,
  type Action,
  type Video,
} from "./core.ts";
export const listId = () =>
  location.pathname === "/playlist"
    ? new URLSearchParams(location.search).get("list")
    : null;
export function config(rows = false) {
  const node = document.createElement("span");
  node.hidden = true;
  if (rows) node.dataset.rows = "1";
  document.documentElement.append(node);
  node.dispatchEvent(new Event("yt-sort:context", { bubbles: true }));
  node.remove();
  if (node.textContent) return JSON.parse(node.textContent);
  const data = (window as any).ytcfg?.data_;
  return {
    context: data?.INNERTUBE_CONTEXT,
    key: data?.INNERTUBE_API_KEY,
    account: data?.SESSION_INDEX,
    rows: rows
      ? Array.from(
          document.querySelectorAll("ytd-playlist-video-renderer"),
          (e: any) => e.data?.setVideoId,
        )
      : [],
  };
}
export function count() {
  for (const el of document.querySelectorAll(
    ".ytContentMetadataViewModelMetadataRow span,.metadata-stats span,ytd-playlist-header-renderer #stats span",
  )) {
    const n = parseCount(el.textContent ?? "");
    if (n !== null) return n;
  }
  return null;
}
export function check(list: string, signal: AbortSignal) {
  if (signal.aborted || listId() !== list) throw Error("stop");
}
export function pause(ms: number, signal: AbortSignal) {
  return new Promise<void>((ok, fail) => {
    if (signal.aborted) return fail(Error("stop"));
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", abort);
      ok();
    }, ms);
    function abort() {
      clearTimeout(timer);
      fail(Error("stop"));
    }
    signal.addEventListener("abort", abort, { once: true });
  });
}
const textOf = (o: any): string =>
  String(
    o?.simpleText ?? o?.runs?.map((r: any) => r.text).join("") ?? "",
  ).trim();
function harvest(root: any, out: Video[]) {
  let token = "",
    recognized = false,
    reported: number | null = null;
  function walk(o: any) {
    if (!o || typeof o !== "object") return;
    if (o.playlistHeaderRenderer)
      reported = parseCount(textOf(o.playlistHeaderRenderer.numVideosText));
    if (o.playlistVideoListRenderer) recognized = true;
    if (Array.isArray(o) && o.some((r) => r?.playlistVideoRenderer)) {
      recognized = true;
      for (const entry of o) {
        const r = entry?.playlistVideoRenderer;
        if (entry?.continuationItemRenderer) {
          const item = entry.continuationItemRenderer;
          token =
            item.continuationEndpoint?.continuationCommand?.token ||
            item.button?.buttonRenderer?.command?.continuationCommand?.token;
          if (!token) throw Error("partial");
        }
        if (!r) continue;
        const title = textOf(r.title);
        out.push({
          title,
          channel: textOf(r.shortBylineText || r.longBylineText),
          id: r.videoId || "",
          key: r.setVideoId || "",
          reason: classify(r, title),
          seconds:
            r.isLive ||
            r.isUpcoming ||
            r.upcomingEventData ||
            r.thumbnailOverlays?.some((o: any) =>
              ["LIVE", "UPCOMING"].includes(
                o.thumbnailOverlayTimeStatusRenderer?.style,
              ),
            )
              ? null
              : /^\d+$/.test(String(r.lengthSeconds))
                ? Number(r.lengthSeconds)
                : null,
        });
      }
      return;
    }
    for (const child of Object.values(o)) walk(child);
  }
  walk(root);
  if (!recognized) throw Error("partial");
  return { token, reported };
}
async function request(
  list: string,
  signal: AbortSignal,
  body: object,
  write = false,
) {
  const { context, key, account } = config();
  if (!context) throw Error("offline");
  const auth = await sapisidHash();
  if (write && !auth) throw Error("login");
  check(list, signal);
  const url =
    "https://www.youtube.com/youtubei/v1/browse" +
    (write ? "/edit_playlist" : "") +
    "?prettyPrint=false" +
    (key ? "&key=" + encodeURIComponent(key) : "");
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "X-Origin": location.origin,
  };
  if (auth) headers.Authorization = auth;
  if (account != null) headers["X-Goog-AuthUser"] = String(account);
  const res = await fetch(url, {
    credentials: "include",
    method: "POST",
    headers,
    body: JSON.stringify({ context, ...body }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(25000)]),
  });
  if (res.status === 429) throw Error("limit");
  if (!res.ok) throw Error(write ? "rejected" : "offline");
  const json = await res.json();
  if (
    json.error ||
    (write && json.status && json.status !== "STATUS_SUCCEEDED")
  )
    throw Error("rejected");
  return json;
}
export const send = (list: string, signal: AbortSignal, actions: Action[]) =>
  request(list, signal, { playlistId: list, actions }, true);
export async function read(
  list: string,
  signal: AbortSignal,
  afterDelete = false,
) {
  const out: Video[] = [],
    seen = new Set<string>();
  let token = "",
    reported: number | null = null;
  do {
    if (seen.has(token) || seen.size > 100) throw Error("partial");
    seen.add(token);
    const page = await request(
      list,
      signal,
      token
        ? { continuation: token }
        : { browseId: "VL" + list, params: "wgYCCAA=" },
    );
    const before = out.length,
      part = harvest(page, out);
    if (before && before === out.length) throw Error("partial");
    reported ??= part.reported;
    token = part.token;
  } while (token);
  check(list, signal);
  // The open tab can predate additions. Only the API reports an exact total.
  const minimum = afterDelete || reported !== null ? null : count();
  if (
    (reported !== null && out.length !== reported) ||
    (minimum !== null && out.length < minimum)
  )
    throw Error("partial");
  return out;
}
export function assertWritable(a: Video[]) {
  if (!complete(a, null)) throw Error("partial");
}
