const fireMouse = (type: string, elem: Element, cx: number, cy: number) => {
  elem.dispatchEvent(
    new MouseEvent(type, {
      view: window,
      bubbles: true,
      cancelable: true,
      clientX: cx,
      clientY: cy,
    }),
  );
};
// Reproduce the full pointer and drag event sequence between two playlist handles.
const simulateDrag = (elemDrag: Element, elemDrop: Element) => {
  let p = elemDrag.getBoundingClientRect();
  const c1x = Math.floor((p.left + p.right) / 2),
    c1y = Math.floor((p.top + p.bottom) / 2);
  p = elemDrop.getBoundingClientRect();
  const c2x = Math.floor((p.left + p.right) / 2),
    c2y = Math.floor((p.top + p.bottom) / 2);
  fireMouse("mousemove", elemDrag, c1x, c1y);
  fireMouse("mouseenter", elemDrag, c1x, c1y);
  fireMouse("mouseover", elemDrag, c1x, c1y);
  fireMouse("mousedown", elemDrag, c1x, c1y);
  fireMouse("dragstart", elemDrag, c1x, c1y);
  fireMouse("drag", elemDrag, c1x, c1y);
  fireMouse("mousemove", elemDrag, c1x, c1y);
  fireMouse("drag", elemDrag, c2x, c2y);
  fireMouse("mousemove", elemDrop, c2x, c2y);
  fireMouse("mouseenter", elemDrop, c2x, c2y);
  fireMouse("dragenter", elemDrop, c2x, c2y);
  fireMouse("mouseover", elemDrop, c2x, c2y);
  fireMouse("dragover", elemDrop, c2x, c2y);
  fireMouse("drop", elemDrop, c2x, c2y);
  fireMouse("dragend", elemDrag, c2x, c2y);
  fireMouse("mouseup", elemDrag, c2x, c2y);
};

export const isVisible = (el: Element | null | undefined) => {
  if (!el || !el.isConnected || !el.getClientRects().length) return false;
  const style = getComputedStyle(el);
  return style.display !== "none" && style.visibility !== "hidden";
};
// Return the first rendered match because YouTube often keeps hidden duplicate headers.
const firstVisible = (selector: string) =>
  [...document.querySelectorAll(selector)].find(isVisible);
// Choose a stable visible location in either the current or legacy playlist header.
export const findMountPoint = () => {
  // NEW arch: insert after the VISIBLE actions row. YouTube renders hidden duplicate headers,
  // so we must NOT fall back to a hidden row (the panel would render inside a display:none header).
  // If a row exists but isn't visible yet, return null so the observer retries once it is.
  const rows = [
    ...document.querySelectorAll(".ytFlexibleActionsViewModelActionRow"),
  ];
  if (rows.length) {
    const visRow = rows.find(isVisible);
    if (visRow) return { el: visRow, mode: "after" };
  }
  // Legacy/immersive header. Watch Later has no flexible actions row. Its
  // generic `#container` belongs to the dynamic TITLE component; appending
  // the panel there makes it overflow across the title and Play/Shuffle
  // controls. Mount after the real play/actions row instead.
  const afterCandidates = [
    firstVisible("ytd-playlist-header-renderer .play-menu.wide-screen-form"),
    firstVisible("ytd-playlist-header-renderer .metadata-action-bar"),
    firstVisible("ytd-playlist-header-renderer #actions"),
    firstVisible("ytd-playlist-sidebar-primary-info-renderer #menu"),
  ];
  const afterTarget = afterCandidates.find(isVisible);
  if (afterTarget) return { el: afterTarget, mode: "after" };

  // Last-resort containers are deliberately specific. Never use the first
  // `#container` or the header root: both can be fixed-size internal nodes.
  const appendCandidates = [
    firstVisible("ytd-playlist-header-renderer .metadata-wrapper"),
    firstVisible("ytd-playlist-sidebar-primary-info-renderer"),
  ];
  const appendTarget = appendCandidates.find(isVisible);
  if (appendTarget) return { el: appendTarget, mode: "append" };
  return null;
};
import { config, count, check, pause } from "./youtube.ts";
import { complete, ids, same, type Video } from "./core.ts";
const selector = "ytd-playlist-video-renderer";
const handles = () =>
  Array.from(document.querySelectorAll(selector + " yt-icon#reorder"));
export function access() {
  const first = document.querySelector(selector + " yt-icon#reorder");
  if (isVisible(first) || (first && handles().some(isVisible))) return "";
  const menu = document.querySelector(
    "yt-sort-filter-sub-menu-renderer,ytd-sort-filter-sub-menu-renderer",
  );
  if (first || /manual|вручную|ручной/i.test(menu?.textContent || ""))
    return "manual";
  return "readonly";
}
function collect(): Video[] {
  const keys = config(true).rows;
  return Array.from(document.querySelectorAll(selector), (row, i) => {
    const link = row.querySelector<HTMLAnchorElement>("a#thumbnail");
    const t = link?.querySelector("#text")?.textContent?.trim() || "";
    const seconds = /^\d+:\d\d(:\d\d)?$/.test(t)
      ? t.split(":").reduce((s, x) => 60 * s + Number(x), 0)
      : null;
    return {
      key: keys?.[i] || "",
      id: link?.href ? new URL(link.href).searchParams.get("v") || "" : "",
      title: row.querySelector("#video-title")?.textContent?.trim() || "",
      seconds,
      reason: "",
      channel: row.querySelector("#channel-name")?.textContent?.trim() || "",
    };
  });
}
export async function domRead(
  list: string,
  signal: AbortSignal,
  delay: number,
) {
  const expected = count(),
    top = scrollY;
  try {
    for (let idle = 0; idle < 6;) {
      check(list, signal);
      const n = document.querySelectorAll(selector).length;
      if (expected === null || n >= expected) break;
      scrollTo(0, document.documentElement.scrollHeight);
      await pause(delay, signal);
      idle = n === document.querySelectorAll(selector).length ? idle + 1 : 0;
    }
    const a = collect();
    if (!a.length || expected === null || !complete(a, expected))
      throw Error("partial");
    return a;
  } finally {
    if (!signal.aborted) scrollTo(0, top);
  }
}
export async function drag(
  list: string,
  signal: AbortSignal,
  a: Video[],
  target: string[],
  delay: number,
  tick: (n: number, total: number) => void,
) {
  const top = scrollY,
    live = ids(a);
  try {
    for (let i = 0; i < target.length; i++) {
      if (live[i] === target[i]) continue;
      check(list, signal);
      const from = live.indexOf(target[i]),
        h = handles();
      if (
        access() ||
        h.length !== live.length ||
        !same(config(true).rows, live)
      )
        throw Error("changed");
      h[i].scrollIntoView({ block: "center" });
      await pause(80, signal);
      check(list, signal);
      simulateDrag(h[from], h[i]);
      live.splice(i, 0, ...live.splice(from, 1));
      await pause(delay, signal);
      for (let n = 0; n < 10 && !same(config(true).rows, live); n++)
        await pause(200, signal);
      if (!same(config(true).rows, live)) throw Error("verify");
      tick(i + 1, target.length);
    }
  } finally {
    if (!signal.aborted) scrollTo(0, top);
  }
}
