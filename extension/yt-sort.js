// ==UserScript==
// @name              yt-sort
// @namespace         https://github.com/quisty1/yt-sort/
// @version           1.0.0
// @description       Sort playlists by duration, see total watch time, and remove unavailable videos.
// @author            Yaroslav
// @homepageURL       https://github.com/quisty1/yt-sort
// @supportURL        https://github.com/quisty1/yt-sort/issues
// @icon              https://raw.githubusercontent.com/quisty1/yt-sort/main/extension/icons/icon48.png
// @downloadURL       https://raw.githubusercontent.com/quisty1/yt-sort/main/extension/yt-sort.js
// @updateURL         https://raw.githubusercontent.com/quisty1/yt-sort/main/extension/yt-sort.js
// @match             https://www.youtube.com/*
// @grant             none
// @run-at            document-idle
// ==/UserScript==

"use strict";
(() => {
  // src/core.ts
  var ids = (a) => a.map((x) => x.key);
  var same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
  function complete(a, reported) {
    const keys = new Set(ids(a));
    return (reported === null || a.length === reported) && keys.size === a.length && !keys.has("");
  }
  function classify(r, title) {
    if (r.isPlayable === true) return "";
    if (r.isPlayable !== false && !r.unplayableText) return "";
    if (r.isPlayable === false && /^\[?(deleted video|видео удалено|удаленное видео|удалённое видео)\]?$/i.test(
      title
    ))
      return "deleted";
    if (/private video|приватное видео|личное видео|доступ ограничен/i.test(title))
      return "private";
    return "unavailable";
  }
  function parseCount(s) {
    const match = s.match(
      /(\d[\d.,\s]*)\s*(?:videos?\b|видео|ролик(?:ов|а)?|vidéos?)/i
    );
    return match ? Number(match[1].replace(/\D/g, "")) : null;
  }
  function eligible(v, o) {
    return !v.reason && v.seconds !== null && v.seconds >= o.min && v.seconds <= o.max;
  }
  function order(a, o) {
    const selected = a.filter((v) => eligible(v, o)).sort((a2, b) => (a2.seconds - b.seconds) * (o.desc ? -1 : 1));
    const fixed = (v) => !eligible(v, o) && (v.seconds === null || v.reason ? o.unknownFixed : o.fixed);
    const queue = selected.concat(a.filter((v) => !eligible(v, o) && !fixed(v)));
    let i = 0;
    return a.map((v) => fixed(v) ? v : queue[i++]);
  }
  function restore(a, keys) {
    const map = new Map(a.map((v) => [v.key, v]));
    const queue = keys.flatMap((k) => map.get(k) ?? []);
    const known = new Set(keys);
    let i = 0;
    return a.map((v) => known.has(v.key) ? queue[i++] : v);
  }
  function moves(before, target) {
    const index = new Map(before.map((k, i) => [k, i]));
    if (index.size !== before.length || before.length !== target.length || new Set(target).size !== before.length || target.some((k) => !index.has(k)))
      throw Error("changed");
    const seq = target.map((k) => index.get(k));
    const tails = [], prev = [];
    seq.forEach((x, i) => {
      let l = 0, r = tails.length;
      while (l < r) {
        const m = l + r >> 1;
        if (seq[tails[m]] < x) l = m + 1;
        else r = m;
      }
      prev[i] = tails[l - 1] ?? -1;
      tails[l] = i;
    });
    const keep = /* @__PURE__ */ new Set();
    for (let i = tails.at(-1) ?? -1; i >= 0; i = prev[i]) keep.add(i);
    return target.flatMap(
      (k, i) => keep.has(i) ? [] : [
        {
          action: "ACTION_MOVE_VIDEO_AFTER",
          setVideoId: k,
          ...i ? { movedSetVideoIdPredecessor: target[i - 1] } : {}
        }
      ]
    );
  }
  function duplicates(a) {
    const seen = /* @__PURE__ */ new Set(), out = /* @__PURE__ */ new Set();
    for (const v of a)
      if (v.id && !v.reason) {
        if (seen.has(v.id)) out.add(v.id);
        seen.add(v.id);
      }
    return a.filter((v) => out.has(v.id) && !v.reason);
  }
  function stats(a) {
    const times = a.flatMap((v) => v.reason || v.seconds === null ? [] : [v.seconds]).sort((x, y) => x - y);
    const n = times.length, total = times.reduce((x, y) => x + y, 0);
    const bins = [0, 0, 0, 0, 0];
    for (const t of times)
      bins[t < 300 ? 0 : t < 900 ? 1 : t < 1800 ? 2 : t < 3600 ? 3 : 4]++;
    return {
      n,
      total,
      avg: n ? Math.round(total / n) : 0,
      median: n ? Math.round((times[n - 1 >> 1] + times[n >> 1]) / 2) : 0,
      min: times[0],
      max: times.at(-1),
      bins
    };
  }
  function clock(s) {
    return [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60].map((n) => String(n).padStart(2, "0")).join(":");
  }
  function serialize(a, format, list) {
    const date = (/* @__PURE__ */ new Date()).toISOString();
    const rows = a.map((v, i) => ({
      ...v,
      position: i + 1,
      url: v.id ? "https://www.youtube.com/watch?v=" + encodeURIComponent(v.id) : ""
    }));
    if (format === "json") return JSON.stringify({ list, date, rows }, null, 2);
    if (format === "csv") {
      const cell = (x) => {
        let s = String(x ?? "");
        if (/^[\s\uFEFF]*[=+@-]|^[\t\r\n]/.test(s)) s = "'" + s;
        return '"' + s.replaceAll('"', '""') + '"';
      };
      return "\uFEFFPosition,Title,Channel,Duration,Seconds,URL,Availability,Reason,Exported\r\n" + rows.map(
        (v) => [
          v.position,
          v.title,
          v.channel,
          v.seconds === null ? "" : clock(v.seconds),
          v.seconds,
          v.url,
          v.reason ? "unavailable" : "available",
          v.reason,
          date
        ].map(cell).join(",")
      ).join("\r\n");
    }
    return rows.map(
      (v) => format === "txt" ? v.url : format === "md" ? "- [" + v.title.replace(/[\\[\]<>]/g, "\\$&").replace(/[\r\n]/g, " ") + "](" + v.url + ")" : v.title + " " + v.url
    ).join("\n");
  }

  // src/youtube.ts
  async function sapisidHash() {
    const get2 = (n) => (document.cookie.split("; ").find((c) => c.startsWith(n + "=")) || "").split("=")[1];
    const sapisid = get2("SAPISID") || get2("__Secure-3PAPISID") || get2("__Secure-1PAPISID");
    if (!sapisid) return null;
    const t = Math.floor(Date.now() / 1e3);
    const origin = "https://www.youtube.com";
    const buf = await crypto.subtle.digest(
      "SHA-1",
      new TextEncoder().encode(`${t} ${sapisid} ${origin}`)
    );
    const hex = [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
    return `SAPISIDHASH ${t}_${hex}`;
  }
  var listId = () => location.pathname === "/playlist" ? new URLSearchParams(location.search).get("list") : null;
  function config(rows = false) {
    const node = document.createElement("span");
    node.hidden = true;
    if (rows) node.dataset.rows = "1";
    document.documentElement.append(node);
    node.dispatchEvent(new Event("yt-sort:context", { bubbles: true }));
    node.remove();
    if (node.textContent) return JSON.parse(node.textContent);
    const data = window.ytcfg?.data_;
    return {
      context: data?.INNERTUBE_CONTEXT,
      key: data?.INNERTUBE_API_KEY,
      account: data?.SESSION_INDEX,
      rows: rows ? Array.from(
        document.querySelectorAll("ytd-playlist-video-renderer"),
        (e) => e.data?.setVideoId
      ) : []
    };
  }
  function count() {
    for (const el2 of document.querySelectorAll(
      ".ytContentMetadataViewModelMetadataRow span,.metadata-stats span,ytd-playlist-header-renderer #stats span"
    )) {
      const n = parseCount(el2.textContent ?? "");
      if (n !== null) return n;
    }
    return null;
  }
  function check(list, signal) {
    if (signal.aborted || listId() !== list) throw Error("stop");
  }
  function pause(ms, signal) {
    return new Promise((ok, fail) => {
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
  var textOf = (o) => String(
    o?.simpleText ?? o?.runs?.map((r) => r.text).join("") ?? ""
  ).trim();
  function harvest(root, out) {
    let token = "", recognized = false, reported = null;
    function walk(o) {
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
            token = item.continuationEndpoint?.continuationCommand?.token || item.button?.buttonRenderer?.command?.continuationCommand?.token;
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
            seconds: r.isLive || r.isUpcoming || r.upcomingEventData || r.thumbnailOverlays?.some(
              (o2) => ["LIVE", "UPCOMING"].includes(
                o2.thumbnailOverlayTimeStatusRenderer?.style
              )
            ) ? null : /^\d+$/.test(String(r.lengthSeconds)) ? Number(r.lengthSeconds) : null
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
  async function request(list, signal, body, write = false) {
    const { context, key, account } = config();
    if (!context) throw Error("offline");
    const auth = await sapisidHash();
    if (write && !auth) throw Error("login");
    check(list, signal);
    const url = "https://www.youtube.com/youtubei/v1/browse" + (write ? "/edit_playlist" : "") + "?prettyPrint=false" + (key ? "&key=" + encodeURIComponent(key) : "");
    const headers = {
      "Content-Type": "application/json",
      "X-Origin": location.origin
    };
    if (auth) headers.Authorization = auth;
    if (account != null) headers["X-Goog-AuthUser"] = String(account);
    const res = await fetch(url, {
      credentials: "include",
      method: "POST",
      headers,
      body: JSON.stringify({ context, ...body }),
      signal: AbortSignal.any([signal, AbortSignal.timeout(25e3)])
    });
    if (res.status === 429) throw Error("limit");
    if (!res.ok) throw Error(write ? "rejected" : "offline");
    const json = await res.json();
    if (json.error || write && json.status && json.status !== "STATUS_SUCCEEDED")
      throw Error("rejected");
    return json;
  }
  var send = (list, signal, actions) => request(list, signal, { playlistId: list, actions }, true);
  async function read(list, signal, afterDelete = false) {
    const out = [], seen = /* @__PURE__ */ new Set();
    let token = "", reported = null;
    do {
      if (seen.has(token) || seen.size > 100) throw Error("partial");
      seen.add(token);
      const page = await request(
        list,
        signal,
        token ? { continuation: token } : { browseId: "VL" + list, params: "wgYCCAA=" }
      );
      const before = out.length, part = harvest(page, out);
      if (before && before === out.length) throw Error("partial");
      reported ??= part.reported;
      token = part.token;
    } while (token);
    check(list, signal);
    const expected = reported ?? (afterDelete ? null : count());
    if (expected !== null && out.length !== expected) throw Error("partial");
    return out;
  }
  function assertWritable(a) {
    if (!complete(a, null)) throw Error("partial");
  }

  // src/dom.ts
  var fireMouse = (type, elem, cx, cy) => {
    elem.dispatchEvent(
      new MouseEvent(type, {
        view: window,
        bubbles: true,
        cancelable: true,
        clientX: cx,
        clientY: cy
      })
    );
  };
  var simulateDrag = (elemDrag, elemDrop) => {
    let p = elemDrag.getBoundingClientRect();
    const c1x = Math.floor((p.left + p.right) / 2), c1y = Math.floor((p.top + p.bottom) / 2);
    p = elemDrop.getBoundingClientRect();
    const c2x = Math.floor((p.left + p.right) / 2), c2y = Math.floor((p.top + p.bottom) / 2);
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
  var isVisible = (el2) => {
    if (!el2 || !el2.isConnected || !el2.getClientRects().length) return false;
    const style = getComputedStyle(el2);
    return style.display !== "none" && style.visibility !== "hidden";
  };
  var firstVisible = (selector2) => [...document.querySelectorAll(selector2)].find(isVisible);
  var findMountPoint = () => {
    const rows = [
      ...document.querySelectorAll(".ytFlexibleActionsViewModelActionRow")
    ];
    if (rows.length) {
      const visRow = rows.find(isVisible);
      if (visRow) return { el: visRow, mode: "after" };
    }
    const afterCandidates = [
      firstVisible("ytd-playlist-header-renderer .play-menu.wide-screen-form"),
      firstVisible("ytd-playlist-header-renderer .metadata-action-bar"),
      firstVisible("ytd-playlist-header-renderer #actions"),
      firstVisible("ytd-playlist-sidebar-primary-info-renderer #menu")
    ];
    const afterTarget = afterCandidates.find(isVisible);
    if (afterTarget) return { el: afterTarget, mode: "after" };
    const appendCandidates = [
      firstVisible("ytd-playlist-header-renderer .metadata-wrapper"),
      firstVisible("ytd-playlist-sidebar-primary-info-renderer")
    ];
    const appendTarget = appendCandidates.find(isVisible);
    if (appendTarget) return { el: appendTarget, mode: "append" };
    return null;
  };
  var selector = "ytd-playlist-video-renderer";
  var handles = () => Array.from(document.querySelectorAll(selector + " yt-icon#reorder"));
  function access() {
    const first = document.querySelector(selector + " yt-icon#reorder");
    if (isVisible(first) || first && handles().some(isVisible)) return "";
    const menu = document.querySelector(
      "yt-sort-filter-sub-menu-renderer,ytd-sort-filter-sub-menu-renderer"
    );
    if (first || /manual|вручную|ручной/i.test(menu?.textContent || ""))
      return "manual";
    return "readonly";
  }
  function collect() {
    const keys = config(true).rows;
    return Array.from(document.querySelectorAll(selector), (row, i) => {
      const link = row.querySelector("a#thumbnail");
      const t = link?.querySelector("#text")?.textContent?.trim() || "";
      const seconds = /^\d+:\d\d(:\d\d)?$/.test(t) ? t.split(":").reduce((s, x) => 60 * s + Number(x), 0) : null;
      return {
        key: keys?.[i] || "",
        id: link?.href ? new URL(link.href).searchParams.get("v") || "" : "",
        title: row.querySelector("#video-title")?.textContent?.trim() || "",
        seconds,
        reason: "",
        channel: row.querySelector("#channel-name")?.textContent?.trim() || ""
      };
    });
  }
  async function domRead(list, signal, delay) {
    const expected = count(), top = scrollY;
    try {
      for (let idle = 0; idle < 6; ) {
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
  async function drag(list, signal, a, target, delay, tick) {
    const top = scrollY, live = ids(a);
    try {
      for (let i = 0; i < target.length; i++) {
        if (live[i] === target[i]) continue;
        check(list, signal);
        const from = live.indexOf(target[i]), h = handles();
        if (access() || h.length !== live.length || !same(config(true).rows, live))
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

  // src/store.ts
  var defaults = {
    min: 0,
    max: 0,
    desc: false,
    fixed: false,
    unknownFixed: false,
    lang: "auto",
    reload: true,
    mode: "full",
    batch: 40,
    delay: 400
  };
  function options(s) {
    return { ...s, min: s.min * 60, max: s.max ? s.max * 60 : Infinity };
  }
  var prefix = "yt-sort:";
  var store = globalThis.chrome?.storage?.local;
  async function get(key, fallback) {
    const k = prefix + key;
    const v = store ? (await store.get(k))[k] : JSON.parse(localStorage.getItem(k) || "null");
    return v ?? fallback;
  }
  async function put(key, value) {
    const k = prefix + key;
    if (store) await store.set({ [k]: value });
    else localStorage.setItem(k, JSON.stringify(value));
  }
  async function clear() {
    if (store) await store.clear();
    else
      for (const k of Object.keys(localStorage))
        if (k.startsWith(prefix)) localStorage.removeItem(k);
    localStorage.removeItem("ytsort.settings");
    sessionStorage.removeItem("ytsort:log");
    sessionStorage.removeItem("yt-sort:log");
    sessionStorage.removeItem("yt-sort:result");
  }
  async function load(id) {
    const local = await get("prefs:" + id, null);
    const global = await get("global", null);
    let legacy = {};
    if (!global && !local) {
      try {
        const old = JSON.parse(localStorage.getItem("ytsort.settings") || "null");
        if (old)
          legacy = {
            desc: old.sortMode === "desc",
            min: old.filterEnabled ? Math.floor(old.filterMinSec / 60) || 0 : 0,
            max: old.filterEnabled ? Math.floor(old.filterMaxSec / 60) || 0 : 0,
            reload: old.reloadAfterSort !== false
          };
      } catch {
      }
    }
    const s = { ...defaults, ...legacy, ...global, ...local };
    if (!Number.isInteger(s.batch) || s.batch < 1 || s.batch > 100)
      s.batch = defaults.batch;
    if (!Number.isInteger(s.delay) || s.delay < 100 || s.delay > 5e3)
      s.delay = defaults.delay;
    if (!Number.isInteger(s.min) || s.min < 0 || s.min > 6e3) s.min = 0;
    if (!Number.isInteger(s.max) || s.max < 0 || s.max > 6e3) s.max = 0;
    if (s.max && s.min > s.max) [s.min, s.max] = [s.max, s.min];
    return { s, local: !!local };
  }
  async function save(id, s, local) {
    if (!local) await put("global", s);
    await put("prefs:" + id, local ? s : null);
  }
  async function historyFor(id) {
    const key = "history:" + id;
    const all = await get(key, []);
    const recent = all.filter((v) => Date.now() - v.at < 30 * 864e5);
    if (recent.length !== all.length) await put(key, recent);
    return recent;
  }
  async function backup(id, item) {
    const key = "history:" + id;
    const all = await historyFor(id);
    await put(key, [item, ...all].slice(0, 5));
    const saved = (await historyFor(id))[0];
    if (saved?.at !== item.at || JSON.stringify(saved.keys) !== JSON.stringify(item.keys))
      throw Error("storage");
  }

  // src/operations.ts
  function candidates(a, op) {
    return op === "duplicates" ? duplicates(a) : a.filter((v) => v.reason);
  }
  function canRemove(a, target, op) {
    const keep = new Set(ids(target));
    const allowed = new Set(ids(candidates(a, op)));
    return a.every(
      (v) => keep.has(v.key) || allowed.has(v.key) && (op !== "duplicates" || target.some((x) => x.id === v.id && !x.reason))
    );
  }
  async function apply(list, signal, s, op, before, target, dom, range, tick) {
    const removing = op === "cleanup" || op === "duplicates";
    const guard = () => {
      check(list, signal);
      const reason = access();
      if (reason) throw Error(reason);
    };
    guard();
    assertWritable(before);
    const goal = ids(target);
    const initial = ids(before);
    const kept = new Set(goal);
    const validate = (fresh) => {
      assertWritable(fresh);
      if (!same(ids(fresh), initial) || fresh.some(
        (v, i) => v.id !== before[i].id || v.reason !== before[i].reason || v.seconds !== before[i].seconds
      ))
        throw Error("changed");
      if (removing && !canRemove(fresh, target, op)) throw Error("changed");
    };
    tick("checking");
    const live = dom ? await domRead(list, signal, s.delay) : await read(list, signal);
    validate(live);
    guard();
    if (same(goal, initial)) return live;
    if (!removing) {
      await backup(list, {
        at: Date.now(),
        operation: op,
        keys: initial,
        range
      }).catch(() => {
        throw Error("storage");
      });
      guard();
    }
    if (dom) {
      if (removing) throw Error("offline");
      tick("drag", 0, goal.length);
      await drag(
        list,
        signal,
        live,
        goal,
        s.delay,
        (n, total) => tick("drag", n, total)
      );
      throw Error("verify");
    }
    let current = live;
    for (let pass = 0; pass < 3; pass++) {
      const actions = removing ? current.filter((v) => !kept.has(v.key)).map((v) => ({ action: "ACTION_REMOVE_VIDEO", setVideoId: v.key })) : moves(ids(current), goal);
      for (let i = 0; i < actions.length; i += s.batch) {
        guard();
        const batch = actions.slice(i, i + s.batch);
        if (removing && i > 0) {
          const fresh2 = await read(list, signal, true);
          const done = new Set(actions.slice(0, i).map((x) => x.setVideoId));
          const expected = current.filter((v) => !done.has(v.key));
          if (!same(ids(fresh2), ids(expected)) || fresh2.some(
            (v, j) => v.id !== expected[j].id || v.reason !== expected[j].reason
          ) || !canRemove(fresh2, target, op))
            throw Error("changed");
        }
        guard();
        const stage = removing ? "removing" : pass ? "retry" : "sorting";
        tick(stage, i, actions.length);
        try {
          await send(list, signal, batch);
        } catch (e) {
          check(list, signal);
          if (e instanceof Error && ["limit", "login", "rejected"].includes(e.message))
            throw e;
          throw Error("verify");
        }
        tick(stage, i + batch.length, actions.length);
        await pause(s.delay, signal);
      }
      tick("checking");
      let fresh;
      try {
        fresh = await read(list, signal, removing);
        assertWritable(fresh);
      } catch {
        check(list, signal);
        throw Error("verify");
      }
      guard();
      if (same(ids(fresh), goal) && fresh.every((v, i) => v.id === target[i].id))
        return fresh;
      if (removing || !same(ids(fresh).sort(), [...initial].sort()))
        throw Error("verify");
      if (same(ids(fresh), ids(current))) throw Error("verify");
      current = fresh;
    }
    throw Error("verify");
  }

  // src/ui.ts
  function el(tag, text = "", cls = "") {
    const e = document.createElement(tag);
    e.className = cls;
    if (text) e.textContent = text;
    return e;
  }
  function box(cls, ...children) {
    const e = el("div", "", cls);
    e.append(...children);
    return e;
  }
  var paths = {
    logo: "M3 16V8h4v8zM10 20V4h4v16zM17 18V6h4v12z",
    settings: "M4 7h5m4 0h7M4 17h9m4 0h3M9 7a2 2 0 1 0 4 0 2 2 0 1 0 -4 0M13 17a2 2 0 1 0 4 0 2 2 0 1 0 -4 0",
    up: "M6 15l6-6 6 6",
    down: "M6 9l6 6 6-6",
    close: "M6 6l12 12M6 18L18 6",
    asc: "M3 6h6M3 12h10M3 18h15",
    desc: "M3 6h15M3 12h10M3 18h6",
    download: "M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5",
    history: "M3 11a9 9 0 1 1 2 7M3 5v6h6m3-4v6l3 2",
    graph: "M5 19v-6M12 19V4M19 19V9",
    refresh: "M20 10a8 8 0 1 0 -1 7M20 4v6h-6",
    compact: "M3 5h18v14H3zM3 10h18"
  };
  function icon(name) {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("class", "i-" + name);
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("viewBox", "0 0 24 24");
    for (const d of paths[name].split(/(?=M)/)) {
      const p = document.createElementNS(ns, "path");
      p.setAttribute("d", d);
      p.setAttribute("fill", name === "logo" ? "currentColor" : "none");
      p.setAttribute("stroke", "currentColor");
      p.setAttribute("stroke-width", "1.8");
      p.setAttribute("stroke-linecap", "round");
      p.setAttribute("stroke-linejoin", "round");
      svg.append(p);
    }
    return svg;
  }
  function button(label, click, cls = "", glyph = "") {
    const b = el("button", cls === "icon" ? "" : label, cls);
    b.type = "button";
    if (glyph) b.prepend(icon(glyph));
    if (cls === "icon") {
      b.title = label;
      b.setAttribute("aria-label", label);
    }
    b.onclick = () => click();
    return b;
  }
  function select(label, items, value) {
    const e = el("select");
    e.setAttribute("aria-label", label);
    for (const [id, text] of items) e.add(new Option(text, id));
    e.value = value;
    return e;
  }
  function input(type, value, min = 0, max = 6e3) {
    const e = el("input");
    e.type = type;
    if (typeof value === "boolean") e.checked = value;
    else {
      e.required = true;
      e.value = String(value);
      e.min = String(min);
      e.max = String(max);
    }
    return e;
  }
  function field(label, control) {
    const e = el("label");
    if (control instanceof HTMLInputElement && control.type === "checkbox")
      e.append(control, label);
    else e.append(label, control);
    return e;
  }
  var line = (label, value) => box("line", el("span", label), el("small", value));
  function pageList(a, render, more) {
    const root = box("scroll");
    let i = 0;
    const add = () => {
      next.remove();
      const end = Math.min(i + 60, a.length);
      while (i < end) {
        root.append(render(a[i], i));
        i++;
      }
      if (i < a.length) {
        next.textContent = more + " \xB7 " + (a.length - i);
        root.append(next);
      }
    };
    const next = button(more, add, "wide");
    add();
    return root;
  }

  // src/panel.css
  var panel_default = ':host {\n  display: block;\n  min-width: 0;\n  width: 100%;\n  margin: 12px 0;\n  color-scheme: light;\n  --bg: #fff;\n  --surface: #f2f2f2;\n  --hover: #e8e8e8;\n  --text: #101010;\n  --dim: #606060;\n  --border: #0002;\n  --accent: #065fd4;\n  --warn: #885300;\n  --good: #13723d;\n  --danger: #b62320;\n  --main: #101010;\n  --ink: white;\n  --pressed: #303030;\n  font:\n    14px/1.4 Roboto,\n    Arial,\n    sans-serif;\n  text-align: start;\n  color: var(--text);\n  font-variant-numeric: tabular-nums;\n  letter-spacing: normal;\n}\n:host([dark]) {\n  color-scheme: dark;\n  --bg: #212121;\n  --surface: #303030;\n  --hover: #414141;\n  --text: #f5f5f5;\n  --dim: #b9b9b9;\n  --border: #fff2;\n  --accent: #63b4ff;\n  --good: #76db97;\n  --warn: #fac575;\n  --danger: #ff8884;\n  --main: #f4f4f4;\n  --ink: #111;\n  --pressed: #dcdcdc;\n}\n* {\n  box-sizing: border-box;\n}\nsection,\ndialog {\n  background: var(--bg);\n  color: var(--text);\n  border: 1px solid var(--border);\n  border-radius: 18px;\n  padding: 14px;\n}\nsection {\n  container-type: inline-size;\n}\ndialog {\n  width: min(470px, 94vw);\n  max-height: 88dvh;\n  padding: 22px;\n  box-shadow: 0 16px 60px #0004;\n  overscroll-behavior: contain;\n  animation: appear 0.16s ease-out;\n}\ndialog::backdrop {\n  background: #0009;\n}\n@keyframes appear {\n  from {\n    opacity: 0;\n    transform: translateY(6px);\n  }\n}\n@keyframes shimmer {\n  50% {\n    opacity: 0.4;\n  }\n}\n.row,\nheader,\nfooter,\nlabel,\n.line {\n  display: flex;\n  align-items: center;\n  gap: 8px;\n  justify-content: space-between;\n}\nheader {\n  gap: 4px;\n}\nfooter {\n  margin-top: 16px;\n  flex-wrap: wrap;\n  justify-content: flex-end;\n}\n.line {\n  align-items: flex-start;\n  padding: 9px 0;\n  border-bottom: 1px solid var(--border);\n  overflow-wrap: anywhere;\n}\n.line > span:first-child {\n  flex: 1;\n  min-width: 0;\n}\n.line small {\n  max-width: 46%;\n  text-align: end;\n}\nlabel {\n  cursor: pointer;\n  margin: 11px 0;\n  justify-content: flex-start;\n}\nlabel input:not([type="checkbox"]),\nlabel select {\n  margin-inline-start: auto;\n}\ninput,\nselect,\nbutton {\n  font: inherit;\n  color: inherit;\n  border: 0;\n  background: var(--surface);\n  border-radius: 10px;\n  padding: 8px;\n  min-width: 0;\n}\ninput[type="checkbox"] {\n  width: 17px;\n  height: 17px;\n  flex: none;\n  margin: 0;\n  accent-color: var(--main);\n}\ninput[type="number"] {\n  width: 82px;\n}\nselect {\n  max-width: 100%;\n  cursor: pointer;\n  text-overflow: ellipsis;\n}\nbutton {\n  display: inline-flex;\n  align-items: center;\n  justify-content: center;\n  gap: 6px;\n  font-weight: 500;\n  cursor: pointer;\n  transition:\n    background 0.15s,\n    transform 0.12s;\n  min-height: 34px;\n  padding: 7px 12px;\n  border-radius: 20px;\n}\nbutton:hover {\n  background: var(--hover);\n}\nbutton:active {\n  transform: scale(0.98);\n}\nbutton:disabled {\n  opacity: 0.48;\n  cursor: default;\n  transform: none;\n}\nbutton.primary {\n  color: var(--ink);\n  background: var(--main);\n  font-weight: 600;\n  min-height: 38px;\n}\nbutton.primary:hover {\n  background: var(--pressed);\n}\nbutton.danger {\n  color: white;\n  background: #ba2722;\n}\nbutton.danger:hover {\n  background: #a01e19;\n}\nbutton.plain,\n.icon {\n  background: transparent;\n  font-size: 13px;\n  padding: 6px;\n}\nbutton.plain:hover,\n.icon:hover {\n  background: var(--surface);\n}\n.icon {\n  width: 32px;\n  flex: none;\n}\nsvg {\n  width: 17px;\n  height: 17px;\n  flex: none;\n}\n.brand {\n  font-size: 16px;\n  font-weight: 700;\n  display: flex;\n  gap: 7px;\n  align-items: center;\n  margin-inline-end: auto;\n  letter-spacing: -0.4px;\n}\n.brand svg {\n  color: #f33;\n  width: 23px;\n  height: 23px;\n}\nsmall,\n.muted,\nsummary {\n  font-size: 13px;\n  color: var(--dim);\n}\nsummary {\n  cursor: pointer;\n  padding: 8px 0;\n}\nh2,\nh3,\np {\n  margin: 0;\n}\nh2 {\n  font-size: 19px;\n}\nh3 {\n  font-size: 14px;\n  margin: 12px 0 6px;\n}\np {\n  margin: 10px 0;\n  overflow-wrap: anywhere;\n}\n.hero {\n  padding: 9px 0 12px;\n  display: flex;\n  justify-content: space-between;\n  align-items: center;\n  gap: 6px;\n}\n.hero strong {\n  font-size: 22px;\n  letter-spacing: -0.55px;\n  font-weight: 650;\n  display: block;\n}\n.hero small {\n  display: block;\n  margin-top: 1px;\n}\n.segment {\n  display: flex;\n  position: relative;\n  background: var(--surface);\n  border-radius: 12px;\n  padding: 3px;\n}\n.segment:before {\n  content: "";\n  position: absolute;\n  inset: 3px 50% 3px 3px;\n  background: var(--bg);\n  border-radius: 10px;\n  box-shadow: 0 1px 3px #0002;\n  transition: transform 0.18s;\n}\n.segment.reverse:before {\n  transform: translateX(100%);\n}\n.segment button {\n  background: transparent;\n  flex: 1;\n  font-size: 13px;\n  padding: 5px;\n  color: var(--dim);\n  position: relative;\n}\n.segment [aria-pressed="true"] {\n  color: var(--text);\n  font-weight: 600;\n}\n.wide {\n  width: 100%;\n  margin-top: 9px;\n}\n.range {\n  display: flex;\n  align-items: center;\n  gap: 6px;\n  margin-top: 8px;\n}\n.range select {\n  flex: 1;\n  font-size: 13px;\n  background: transparent;\n  border: 1px solid var(--border);\n}\n.tools {\n  border-top: 1px solid var(--border);\n  margin-top: 10px;\n  padding-top: 5px;\n  gap: 0;\n  flex-wrap: wrap;\n}\n.tools button {\n  color: var(--dim);\n}\n.warn {\n  color: var(--warn);\n}\n.good {\n  color: var(--good);\n}\n.error {\n  color: var(--danger);\n}\n.link {\n  color: var(--accent);\n}\n.notice {\n  font-size: 13px;\n  margin-top: 8px;\n  animation: appear 0.15s;\n}\n.scroll {\n  max-height: 43dvh;\n  overflow: auto;\n  margin-top: 10px;\n  padding: 0 6px;\n  overscroll-behavior: contain;\n}\n.scroll label {\n  align-items: flex-start;\n  overflow-wrap: anywhere;\n}\n.scroll label small {\n  display: block;\n}\nprogress {\n  accent-color: var(--accent);\n  height: 10px;\n  width: 100%;\n  margin: 8px 0;\n}\n.bars {\n  display: grid;\n  grid-template-columns: auto 1fr auto;\n  gap: 6px 12px;\n  align-items: center;\n  margin: 10px 0;\n  font-size: 13px;\n}\n.skeleton {\n  border-radius: 9px;\n  height: 52px;\n  background: var(--surface);\n  animation: shimmer 1s infinite;\n  margin: 10px 0;\n}\npre {\n  white-space: pre-wrap;\n  overflow-wrap: anywhere;\n  font: 12px/1.5 monospace;\n  max-height: 190px;\n  overflow: auto;\n}\n:focus-visible {\n  outline: 2px solid var(--accent);\n  outline-offset: 2px;\n}\n@container (max-width:248px) {\n  .hero strong {\n    font-size: 18px;\n  }\n  .segment button {\n    font-size: 12px;\n    gap: 2px;\n  }\n  .tools button.plain svg {\n    display: none;\n  }\n  .brand {\n    font-size: 14px;\n  }\n  .segment svg {\n    display: none;\n  }\n}\n/* Motion */\nsection {\n  position: relative;\n  isolation: isolate;\n  overflow: hidden;\n  transition:\n    border-color 0.25s,\n    box-shadow 0.25s;\n}\nsection::before {\n  content: "";\n  position: absolute;\n  inset: 0;\n  z-index: -1;\n  pointer-events: none;\n  opacity: 0;\n  background: radial-gradient(\n    220px circle at var(--x, 50%) var(--y, 0),\n    color-mix(in srgb, var(--accent) 16%, transparent),\n    transparent\n  );\n  transition: opacity 0.3s;\n}\nsvg,\nsvg path {\n  transform-box: fill-box;\n  transform-origin: center;\n  transition: transform 0.3s cubic-bezier(0.3, 1.6, 0.6, 1);\n}\n.i-logo path,\n.i-graph path {\n  transform-origin: bottom;\n}\n.i-asc path,\n.i-desc path {\n  transform-origin: left;\n}\nsvg path:nth-child(2) {\n  transition-delay: 0.05s;\n}\nsvg path:nth-child(3) {\n  transition-delay: 0.1s;\n}\nbutton {\n  transition:\n    background 0.18s,\n    color 0.18s,\n    box-shadow 0.18s,\n    transform 0.18s cubic-bezier(0.3, 1.6, 0.6, 1);\n}\nbutton.primary {\n  position: relative;\n  overflow: hidden;\n}\nbutton.primary::after {\n  content: "";\n  position: absolute;\n  inset: 0;\n  pointer-events: none;\n  background: linear-gradient(\n    105deg,\n    transparent 35%,\n    color-mix(in srgb, var(--ink) 30%, transparent) 50%,\n    transparent 65%\n  );\n  transform: translateX(-100%);\n}\nselect,\ninput {\n  transition:\n    background 0.18s,\n    border-color 0.18s,\n    box-shadow 0.18s;\n}\n.line,\n.scroll label {\n  transition: background 0.18s;\n}\n.segment::before {\n  transition: transform 0.28s cubic-bezier(0.3, 1.3, 0.6, 1);\n}\ndialog::backdrop {\n  animation: fade 0.2s;\n}\n.bars progress {\n  transform-origin: left;\n  animation: grow 0.5s cubic-bezier(0.2, 0.8, 0.2, 1) backwards;\n}\n.bars progress:nth-of-type(2) {\n  animation-delay: 0.05s;\n}\n.bars progress:nth-of-type(3) {\n  animation-delay: 0.1s;\n}\n.bars progress:nth-of-type(4) {\n  animation-delay: 0.15s;\n}\n.bars progress:nth-of-type(5) {\n  animation-delay: 0.2s;\n}\n.enter > :not(header) {\n  animation: appear 0.3s ease-out backwards;\n}\n.enter > :nth-child(3) {\n  animation-delay: 0.04s;\n}\n.enter > :nth-child(4) {\n  animation-delay: 0.08s;\n}\n.enter > :nth-child(5) {\n  animation-delay: 0.12s;\n}\n.enter > :nth-child(n + 6) {\n  animation-delay: 0.16s;\n}\n.notice.good,\n.notice.removed {\n  animation: pop 0.4s cubic-bezier(0.3, 1.6, 0.6, 1);\n}\n.busy .i-logo path {\n  animation: equalize 0.8s ease-in-out infinite alternate;\n}\n.busy .i-logo path:nth-child(2) {\n  animation-delay: -0.5s;\n}\n.busy .i-logo path:nth-child(3) {\n  animation-delay: -0.25s;\n}\n@media (hover: hover) {\n  section:hover {\n    border-color: color-mix(in srgb, var(--accent) 35%, var(--border));\n    box-shadow: 0 6px 22px #0002;\n  }\n  section:hover::before {\n    opacity: 1;\n  }\n  .brand:hover .i-logo path:nth-child(1),\n  button:enabled:hover .i-graph path:nth-child(1) {\n    transform: scaleY(1.5);\n  }\n  .brand:hover .i-logo path:nth-child(2),\n  button:enabled:hover .i-graph path:nth-child(2) {\n    transform: scaleY(0.6);\n  }\n  .brand:hover .i-logo path:nth-child(3),\n  button:enabled:hover .i-graph path:nth-child(3) {\n    transform: scaleY(1.2);\n  }\n  button.primary:enabled:hover {\n    transform: translateY(-2px);\n    box-shadow: 0 6px 16px color-mix(in srgb, var(--main) 28%, transparent);\n  }\n  button.primary:enabled:hover::after {\n    transform: translateX(100%);\n    transition: transform 0.6s ease-out;\n  }\n  button:enabled:hover .i-asc path,\n  button:enabled:hover .i-desc path {\n    animation: draw 0.4s ease-out backwards;\n  }\n  button:enabled:hover :is(.i-asc, .i-desc) path:nth-child(2) {\n    animation-delay: 0.07s;\n  }\n  button:enabled:hover :is(.i-asc, .i-desc) path:nth-child(3) {\n    animation-delay: 0.14s;\n  }\n  .segment button:hover {\n    background: transparent;\n    color: var(--text);\n  }\n  .segment:not(.reverse):has(button:last-child:hover)::before {\n    transform: translateX(5%);\n  }\n  .segment.reverse:has(button:first-of-type:hover)::before {\n    transform: translateX(95%);\n  }\n  .range select:hover {\n    border-color: var(--accent);\n    background: var(--surface);\n  }\n  .tools button:hover {\n    color: var(--text);\n  }\n  button.danger:enabled:hover {\n    box-shadow: 0 4px 14px #ba272255;\n  }\n  button:hover .i-settings {\n    transform: scaleX(-1);\n  }\n  button:hover .i-refresh {\n    transform: rotate(180deg);\n  }\n  button:hover .i-close {\n    transform: rotate(90deg);\n  }\n  button:hover .i-history {\n    transform: rotate(-35deg);\n  }\n  button:hover .i-compact {\n    transform: scaleY(0.75);\n  }\n  button:hover .i-up {\n    transform: translateY(-3px);\n  }\n  button:hover .i-down,\n  button:hover .i-download path:first-child {\n    transform: translateY(3px);\n  }\n  .line:hover,\n  .scroll label:hover {\n    background: color-mix(in srgb, var(--surface) 60%, transparent);\n  }\n}\nbutton:enabled:active,\nbutton.primary:enabled:active {\n  transform: scale(0.96);\n}\n@keyframes fade {\n  from {\n    opacity: 0;\n  }\n}\n@keyframes grow {\n  from {\n    transform: scaleX(0);\n  }\n}\n@keyframes draw {\n  from {\n    transform: scaleX(0.2);\n  }\n}\n@keyframes pop {\n  from {\n    opacity: 0;\n    transform: scale(0.92);\n  }\n}\n@keyframes equalize {\n  from {\n    transform: scaleY(0.45);\n  }\n  to {\n    transform: scaleY(1.15);\n  }\n}\n@media (prefers-reduced-motion: reduce) {\n  *,\n  *::before,\n  *::after,\n  *::backdrop {\n    transition: none !important;\n    animation: none !important;\n  }\n}\n.issues {\n  flex-wrap: wrap;\n  gap: 0;\n  margin-top: 6px;\n}\n.issues button {\n  padding: 5px 3px;\n  font-size: 12px;\n}\n.removed {\n  color: var(--good);\n}\n@container (max-width:240px) {\n  .hero {\n    flex-wrap: wrap;\n  }\n  .hero small {\n    font-size: 12px;\n  }\n  .hero strong {\n    font-size: 16px;\n  }\n  .issues {\n    justify-content: center;\n  }\n  .segment button {\n    overflow-wrap: anywhere;\n  }\n}\n\n.notice:empty {\n  display: none;\n}\n';

  // src/main.ts
  var messages = {
    partial: [
      "\u041D\u0435 \u0443\u0434\u0430\u043B\u043E\u0441\u044C \u043F\u043E\u0434\u0442\u0432\u0435\u0440\u0434\u0438\u0442\u044C \u043F\u043E\u043B\u043D\u044B\u0439 \u0441\u043E\u0441\u0442\u0430\u0432. \u041E\u0431\u043D\u043E\u0432\u0438\u0442\u0435 \u0434\u0430\u043D\u043D\u044B\u0435.",
      "Incomplete playlist. Refresh the data."
    ],
    changed: [
      "\u041F\u043B\u0435\u0439\u043B\u0438\u0441\u0442 \u0438\u0437\u043C\u0435\u043D\u0438\u043B\u0441\u044F. \u041F\u0440\u043E\u0432\u0435\u0440\u044C\u0442\u0435 \u043D\u043E\u0432\u044B\u0439 \u0441\u043F\u0438\u0441\u043E\u043A.",
      "Playlist changed. Review it again."
    ],
    verify: [
      "\u0420\u0435\u0437\u0443\u043B\u044C\u0442\u0430\u0442 \u043D\u0435 \u043F\u043E\u0434\u0442\u0432\u0435\u0440\u0436\u0434\u0451\u043D. \u041F\u0440\u043E\u0432\u0435\u0440\u044C\u0442\u0435 \u043F\u043E\u0440\u044F\u0434\u043E\u043A \u043F\u043E\u0432\u0442\u043E\u0440\u043D\u043E.",
      "Result unconfirmed. Verify the order again."
    ],
    rejected: [
      "YouTube \u043E\u0442\u043A\u043B\u043E\u043D\u0438\u043B \u0437\u0430\u043F\u0440\u043E\u0441. \u041E\u0431\u043D\u043E\u0432\u0438\u0442\u0435 \u0441\u0442\u0440\u0430\u043D\u0438\u0446\u0443.",
      "YouTube rejected the request. Reload the page."
    ],
    limit: [
      "YouTube \u043E\u0433\u0440\u0430\u043D\u0438\u0447\u0438\u043B \u0437\u0430\u043F\u0440\u043E\u0441\u044B. \u041F\u043E\u043F\u0440\u043E\u0431\u0443\u0439\u0442\u0435 \u043F\u043E\u0437\u0436\u0435.",
      "YouTube is rate limiting requests. Try later."
    ],
    storage: [
      "\u041D\u0435 \u0443\u0434\u0430\u043B\u043E\u0441\u044C \u0441\u043E\u0445\u0440\u0430\u043D\u0438\u0442\u044C \u0434\u0430\u043D\u043D\u044B\u0435. \u041F\u0440\u043E\u0432\u0435\u0440\u044C\u0442\u0435 \u0441\u0432\u043E\u0431\u043E\u0434\u043D\u043E\u0435 \u043C\u0435\u0441\u0442\u043E.",
      "Unable to save data. Check available storage."
    ],
    login: [
      "\u0412\u043E\u0439\u0434\u0438\u0442\u0435 \u0432 YouTube \u0438 \u043F\u043E\u0432\u0442\u043E\u0440\u0438\u0442\u0435 \u043F\u043E\u043F\u044B\u0442\u043A\u0443.",
      "Sign in to YouTube and try again."
    ],
    stop: ["\u041E\u0441\u0442\u0430\u043D\u043E\u0432\u043B\u0435\u043D\u043E.", "Stopped."],
    manual: [
      "\u0412 \u043C\u0435\u043D\u044E YouTube \u0432\u044B\u0431\u0435\u0440\u0438\u0442\u0435 \xAB\u0412\u0440\u0443\u0447\u043D\u0443\u044E\xBB.",
      "Set YouTube\u2019s sort order to Manual."
    ],
    readonly: [
      "\u0422\u043E\u043B\u044C\u043A\u043E \u043F\u0440\u043E\u0441\u043C\u043E\u0442\u0440. \u0420\u0435\u0434\u0430\u043A\u0442\u0438\u0440\u043E\u0432\u0430\u043D\u0438\u0435 \u043D\u0435\u0434\u043E\u0441\u0442\u0443\u043F\u043D\u043E.",
      "Read only. Editing is unavailable."
    ],
    offline: [
      "\u041D\u0435\u0442 \u0441\u0432\u044F\u0437\u0438 \u0441 YouTube. \u041E\u0431\u043D\u043E\u0432\u0438\u0442\u0435 \u0434\u0430\u043D\u043D\u044B\u0435.",
      "Could not reach YouTube. Refresh the data."
    ],
    checking: ["\u041F\u0440\u043E\u0432\u0435\u0440\u044F\u0435\u043C \u043F\u043B\u0435\u0439\u043B\u0438\u0441\u0442\u2026", "Checking playlist\u2026"],
    sorting: ["\u0421\u043E\u0440\u0442\u0438\u0440\u0443\u0435\u043C", "Sorting"],
    retry: ["\u041F\u043E\u0432\u0442\u043E\u0440\u043D\u0430\u044F \u0441\u043E\u0440\u0442\u0438\u0440\u043E\u0432\u043A\u0430", "Correcting order"],
    drag: ["\u041F\u0435\u0440\u0435\u043C\u0435\u0449\u0430\u0435\u043C \u043D\u0430 \u0441\u0442\u0440\u0430\u043D\u0438\u0446\u0435", "Moving on page"],
    removing: ["\u0423\u0434\u0430\u043B\u044F\u0435\u043C", "Removing"],
    deleted: ["\u0423\u0434\u0430\u043B\u0435\u043D\u043E", "Deleted"],
    private: ["\u041F\u0440\u0438\u0432\u0430\u0442\u043D\u043E\u0435", "Private"],
    unavailable: ["\u041F\u0440\u0438\u0447\u0438\u043D\u0430 \u043D\u0435\u0438\u0437\u0432\u0435\u0441\u0442\u043D\u0430", "Unavailable"],
    sort: ["\u0421\u043E\u0440\u0442\u0438\u0440\u043E\u0432\u043A\u0430", "Sort"],
    restore: ["\u0412\u043E\u0441\u0441\u0442\u0430\u043D\u043E\u0432\u043B\u0435\u043D\u0438\u0435", "Restore"],
    duplicates: ["\u041F\u043E\u0432\u0442\u043E\u0440\u044B", "Duplicates"],
    cleanup: ["\u041D\u0435\u0434\u043E\u0441\u0442\u0443\u043F\u043D\u044B\u0435 \u0432\u0438\u0434\u0435\u043E", "Unavailable videos"]
  };
  var ranges = [
    [0, 0],
    [0, 5],
    [0, 15],
    [15, 30],
    [30, 60],
    [60, 0]
  ];
  var logKey = "yt-sort:log";
  var Panel = class {
    host = el("div");
    root = this.host.attachShadow({ mode: "open" });
    card = el("section");
    dialog = el("dialog");
    status = box("notice");
    s = { ...defaults };
    local = false;
    a = [];
    dom = false;
    ready = false;
    busy = false;
    message = "";
    tone = "";
    id;
    control = new AbortController();
    goal = null;
    interrupted = null;
    reloadTimer = 0;
    blocked = "";
    lastStage = "";
    didWrite = false;
    started = 0;
    shownDesc = false;
    entered = false;
    ru() {
      return this.s.lang === "ru" || this.s.lang === "auto" && /^ru/i.test(document.documentElement.lang || navigator.language);
    }
    t = (ru, en) => this.ru() ? ru : en;
    msg = (key) => this.t(...messages[key] || messages.offline);
    duration = (n) => {
      const h = Math.floor(n / 3600), m = Math.floor(n / 60) % 60;
      return h ? h + this.t(" \u0447 ", " hr ") + m + this.t(" \u043C\u0438\u043D", " min") : m ? m + this.t(" \u043C\u0438\u043D", " min") : n + this.t(" \u0441", " sec");
    };
    constructor(id) {
      this.id = id;
      this.host.className = "sort-playlist-wrapper";
      this.status.setAttribute("role", "status");
      this.status.setAttribute("aria-live", "polite");
      this.dialog.setAttribute("aria-labelledby", "yt-title");
      this.dialog.onclick = (e) => {
        if (e.target === this.dialog) {
          const r = this.dialog.getBoundingClientRect();
          if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
            this.dialog.close();
        }
      };
      this.root.addEventListener(
        "click",
        (e) => {
          if (!e.isTrusted) e.stopImmediatePropagation();
        },
        true
      );
      this.card.addEventListener("pointermove", (e) => {
        const r = this.card.getBoundingClientRect();
        this.card.style.setProperty("--x", e.clientX - r.left + "px");
        this.card.style.setProperty("--y", e.clientY - r.top + "px");
      });
      this.root.append(el("style", panel_default), this.card, this.dialog);
      this.theme();
    }
    theme() {
      const app = document.querySelector("ytd-app");
      this.host.toggleAttribute(
        "dark",
        document.documentElement.hasAttribute("dark") || !!app?.hasAttribute("dark") || getComputedStyle(document.documentElement).colorScheme === "dark"
      );
    }
    async start() {
      try {
        Object.assign(this, await load(this.id));
        const result = JSON.parse(
          sessionStorage.getItem("yt-sort:result") || "null"
        );
        if (result?.id === this.id && Date.now() - result.at < 3e4) {
          this.message = (result.removing ? this.t("\u2713 \u0423\u0434\u0430\u043B\u0435\u043D\u043E \u0438 \u043F\u0440\u043E\u0432\u0435\u0440\u0435\u043D\u043E \xB7 ", "\u2713 Removed and verified \xB7 ") : this.t("\u2713 \u041F\u043E\u0440\u044F\u0434\u043E\u043A \u043F\u043E\u0434\u0442\u0432\u0435\u0440\u0436\u0434\u0451\u043D \xB7 ", "\u2713 Order verified \xB7 ")) + result.count;
          this.tone = result.removing ? "removed" : "good";
        }
        sessionStorage.removeItem("yt-sort:result");
      } catch {
        this.message = this.msg("storage");
      }
      if (this.host.isConnected) await this.refresh(false, true);
    }
    dispose() {
      this.control.abort();
      clearTimeout(this.reloadTimer);
      this.dialog.close();
      this.host.remove();
    }
    logs() {
      return sessionStorage.getItem(logKey) || "";
    }
    log(text) {
      try {
        sessionStorage.setItem(
          logKey,
          (this.logs() + "\n" + (/* @__PURE__ */ new Date()).toLocaleTimeString() + " " + text).slice(-8e3)
        );
      } catch {
      }
    }
    notify(text, tone = "") {
      this.message = text;
      this.tone = tone;
      this.status.textContent = text;
      this.status.className = "notice " + tone;
      if (text) this.log(text);
    }
    persist() {
      clearTimeout(this.reloadTimer);
      save(this.id, this.s, this.local).catch(
        () => this.notify(this.msg("storage"), "error")
      );
      this.render();
    }
    async refresh(forceDom = false, initial = false) {
      if (this.busy) return;
      clearTimeout(this.reloadTimer);
      this.busy = true;
      this.ready = false;
      this.control = new AbortController();
      const signal = this.control.signal;
      this.render();
      this.status.textContent = this.msg("checking");
      try {
        if (!forceDom && !config().context)
          await new Promise((ok) => setTimeout(ok, 400));
        check(this.id, signal);
        this.dom = forceDom || !config().context;
        this.a = this.dom ? await domRead(this.id, signal, this.s.delay) : await read(this.id, signal);
        check(this.id, signal);
        this.ready = true;
        if (this.goal) {
          if (same(ids(this.a), this.goal) && !this.dom) {
            this.notify(
              this.interrupted === "cleanup" || this.interrupted === "duplicates" ? this.t("\u2713 \u0423\u0434\u0430\u043B\u0435\u043D\u0438\u0435 \u043F\u043E\u0434\u0442\u0432\u0435\u0440\u0436\u0434\u0435\u043D\u043E", "\u2713 Removal verified") : this.t("\u2713 \u041F\u043E\u0440\u044F\u0434\u043E\u043A \u043F\u043E\u0434\u0442\u0432\u0435\u0440\u0436\u0434\u0451\u043D", "\u2713 Order verified"),
              this.interrupted === "cleanup" || this.interrupted === "duplicates" ? "removed" : "good"
            );
            this.goal = null;
          } else this.notify(this.msg("verify"), "warn");
        } else if (!initial || !["good", "removed"].includes(this.tone))
          this.notify(
            this.dom ? this.t(
              "\u0420\u0435\u0437\u0435\u0440\u0432\u043D\u044B\u0439 \u0440\u0435\u0436\u0438\u043C. \u0414\u0430\u043D\u043D\u044B\u0435 \u0441\u043E \u0441\u0442\u0440\u0430\u043D\u0438\u0446\u044B.",
              "Fallback mode. Data from page."
            ) : ""
          );
      } catch (e) {
        this.notify(
          this.msg(signal.aborted ? "stop" : e.message),
          "error"
        );
      } finally {
        this.busy = false;
        this.render();
      }
    }
    show(title, ...children) {
      const h = el("h2", title);
      h.id = "yt-title";
      const close = button(
        this.t("\u0417\u0430\u043A\u0440\u044B\u0442\u044C", "Close"),
        () => this.dialog.close(),
        "icon",
        "close"
      );
      this.dialog.replaceChildren(box("row", h, close), ...children);
      if (!this.dialog.open) this.dialog.showModal();
      this.dialog.scrollTop = 0;
      close.focus();
    }
    footer(...buttons) {
      const f = el("footer");
      f.append(
        button(this.t("\u041E\u0442\u043C\u0435\u043D\u0430", "Cancel"), () => this.dialog.close()),
        ...buttons
      );
      return f;
    }
    countUp(target, total) {
      if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      const start = performance.now();
      const frame = (now) => {
        const p = Math.min(1, Math.max(0, now - start) / 600);
        target.textContent = this.duration(
          Math.round(total * (1 - (1 - p) ** 3))
        );
        if (p < 1 && target.isConnected) requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    }
    rangeLabel() {
      const { min, max } = this.s;
      if (!min && !max) return this.t("\u0412\u0441\u0435 \u0432\u0438\u0434\u0435\u043E", "All videos");
      return (min && max ? min + "\u2013" + max : min ? this.t("\u041E\u0442 ", "From ") + min : this.t("\u0414\u043E ", "Up to ") + max) + this.t(" \u043C\u0438\u043D", " min");
    }
    render() {
      const t = this.t, s = this.s, a = this.a, data = stats(a);
      const collapsed = s.mode === "closed", full = s.mode === "full";
      const focused = this.root.activeElement?.getAttribute("aria-label") || this.root.activeElement?.textContent;
      this.card.replaceChildren();
      this.card.classList.toggle("busy", this.busy);
      const enter = this.ready && !this.busy && !this.entered;
      this.card.classList.toggle("enter", enter);
      this.entered = this.ready && !this.busy;
      this.host.lang = this.dialog.lang = this.card.lang = this.ru() ? "ru" : "en";
      const brand = box("brand", icon("logo"), "yt-sort");
      const head = el("header");
      head.append(brand);
      if (!this.busy && !collapsed) {
        head.append(
          button(
            t("\u041D\u0430\u0441\u0442\u0440\u043E\u0439\u043A\u0438", "Settings"),
            () => this.settings(),
            "icon",
            "settings"
          ),
          button(
            full ? t("\u041A\u043E\u043C\u043F\u0430\u043A\u0442\u043D\u043E", "Compact") : t("\u041F\u043E\u0434\u0440\u043E\u0431\u043D\u0435\u0435", "Expand"),
            () => {
              s.mode = full ? "compact" : "full";
              this.persist();
            },
            "icon",
            "compact"
          )
        );
      }
      if (!this.busy) {
        if (collapsed && this.ready)
          head.append(el("small", a.length + " \xB7 " + this.duration(data.total)));
        const fold = button(
          collapsed ? t("\u0420\u0430\u0437\u0432\u0435\u0440\u043D\u0443\u0442\u044C", "Open") : t("\u0421\u0432\u0435\u0440\u043D\u0443\u0442\u044C", "Collapse"),
          () => {
            s.mode = collapsed ? "full" : "closed";
            this.persist();
          },
          "icon",
          collapsed ? "down" : "up"
        );
        fold.setAttribute("aria-expanded", String(!collapsed));
        head.append(fold);
      }
      this.card.append(head);
      this.status.textContent = this.message;
      this.status.className = "notice " + this.tone;
      if (this.busy) {
        if (!this.ready) this.card.append(box("skeleton"));
        this.card.append(
          this.status,
          button(
            t("\u041E\u0441\u0442\u0430\u043D\u043E\u0432\u0438\u0442\u044C", "Stop"),
            () => {
              this.control.abort();
              this.notify(t("\u041E\u0441\u0442\u0430\u043D\u0430\u0432\u043B\u0438\u0432\u0430\u0435\u043C\u2026", "Stopping\u2026"));
            },
            "wide"
          )
        );
        return;
      }
      if (collapsed) return;
      const refresh = button(
        t("\u041E\u0431\u043D\u043E\u0432\u0438\u0442\u044C \u0434\u0430\u043D\u043D\u044B\u0435", "Refresh data"),
        () => this.refresh(),
        "icon",
        "refresh"
      );
      if (!this.ready) {
        this.card.append(
          this.status,
          button(
            t("\u041F\u043E\u0432\u0442\u043E\u0440\u0438\u0442\u044C \u0437\u0430\u0433\u0440\u0443\u0437\u043A\u0443", "Retry loading"),
            () => this.refresh(),
            "wide"
          )
        );
        if (!this.dom && !this.goal && !access())
          this.card.append(
            button(
              t("\u041F\u0440\u043E\u0447\u0438\u0442\u0430\u0442\u044C \u0441\u043E \u0441\u0442\u0440\u0430\u043D\u0438\u0446\u044B", "Read from page"),
              () => this.refresh(true),
              "plain wide"
            )
          );
        return;
      }
      if (full) {
        const total = el("strong", this.duration(data.total));
        if (enter) this.countUp(total, data.total);
        const hero = box(
          "hero",
          box(
            "",
            total,
            el(
              "small",
              data.n ? t("\u0412 \u0441\u0440\u0435\u0434\u043D\u0435\u043C ", "Average ") + this.duration(data.avg) : t("\u041D\u0435\u0442 \u0434\u043B\u0438\u0442\u0435\u043B\u044C\u043D\u043E\u0441\u0442\u0438", "No durations")
            )
          ),
          box(
            "",
            el("strong", String(a.length)),
            el("small", t("\u0412\u0438\u0434\u0435\u043E", "Videos"))
          ),
          button(
            t("\u0421\u0442\u0430\u0442\u0438\u0441\u0442\u0438\u043A\u0430", "Statistics"),
            () => this.statistics(),
            "icon",
            "graph"
          )
        );
        this.card.append(hero);
      } else
        this.card.append(
          box(
            "row",
            el(
              "small",
              a.length + t(" \u0432\u0438\u0434\u0435\u043E \xB7 ", " videos \xB7 ") + this.duration(data.total)
            ),
            refresh
          )
        );
      this.blocked = access();
      if (!complete(a, null) && a.length) this.blocked = "partial";
      if (!a.length)
        this.card.append(el("p", t("\u041F\u043B\u0435\u0439\u043B\u0438\u0441\u0442 \u043F\u0443\u0441\u0442", "Empty playlist")));
      else if (this.blocked)
        this.card.append(el("p", this.msg(this.blocked), "muted"));
      else if (a.length === 1)
        this.card.append(
          el(
            "p",
            t("\u0414\u043B\u044F \u0441\u043E\u0440\u0442\u0438\u0440\u043E\u0432\u043A\u0438 \u043D\u0443\u0436\u043D\u043E \u0434\u0432\u0430 \u0432\u0438\u0434\u0435\u043E", "Sorting requires two videos")
          )
        );
      else {
        const segment = box("segment" + (this.shownDesc ? " reverse" : ""));
        for (const desc of [false, true]) {
          const b = button(
            desc ? t("\u0414\u043B\u0438\u043D\u043D\u044B\u0435", "Longest first") : t("\u041A\u043E\u0440\u043E\u0442\u043A\u0438\u0435", "Shortest first"),
            () => {
              s.desc = desc;
              this.persist();
            },
            "",
            desc ? "desc" : "asc"
          );
          b.setAttribute("aria-pressed", String(desc === s.desc));
          segment.append(b);
        }
        const choices = ranges.map(([min, max], i) => [
          String(i),
          i === 0 ? t("\u0412\u0441\u0435 \u0432\u0438\u0434\u0435\u043E", "All videos") : (min && max ? min + "\u2013" + max : min ? t("\u041E\u0442 ", "From ") + min : t("\u0414\u043E ", "Up to ") + max) + t(" \u043C\u0438\u043D", " min")
        ]);
        const idx = ranges.findIndex(
          ([min, max]) => min === s.min && max === s.max
        );
        if (idx < 0) choices.push(["-1", this.rangeLabel()]);
        choices.push(["custom", t("\u0421\u0432\u043E\u0439 \u0434\u0438\u0430\u043F\u0430\u0437\u043E\u043D\u2026", "Custom range\u2026")]);
        const range = select(t("\u0414\u043B\u0438\u0442\u0435\u043B\u044C\u043D\u043E\u0441\u0442\u044C", "Duration"), choices, String(idx));
        range.onchange = () => {
          if (range.value === "custom") {
            range.value = String(idx);
            this.custom();
            return;
          }
          [s.min, s.max] = ranges[Number(range.value)];
          this.persist();
        };
        const rule = options(s);
        const match = a.filter((v) => eligible(v, rule));
        this.card.append(segment, box("range", range));
        if (this.shownDesc !== s.desc) {
          segment.getBoundingClientRect();
          segment.classList.toggle("reverse", s.desc);
          this.shownDesc = s.desc;
        }
        if (idx !== 0 || !match.length)
          this.card.append(
            el(
              "p",
              match.length ? t("\u041F\u043E\u0434\u0445\u043E\u0434\u0438\u0442 ", "Matches ") + match.length + " / " + a.length + " \xB7 " + this.duration(stats(match).total) : t(
                "\u0418\u0437\u043C\u0435\u043D\u0438\u0442\u0435 \u0434\u0438\u0430\u043F\u0430\u0437\u043E\u043D. \u041F\u043E\u0434\u0445\u043E\u0434\u044F\u0449\u0438\u0445 \u0432\u0438\u0434\u0435\u043E \u043D\u0435\u0442.",
                "No matches. Change the range."
              ),
              "muted"
            )
          );
        const sort = button(
          t("\u0421\u043E\u0440\u0442\u0438\u0440\u043E\u0432\u0430\u0442\u044C", "Sort playlist"),
          () => this.preview(order(a, options(s)), "sort", false),
          "primary wide",
          s.desc ? "desc" : "asc"
        );
        sort.disabled = !match.length;
        this.card.append(sort);
      }
      this.card.append(this.status);
      if (this.goal)
        this.card.append(
          button(
            t("\u041F\u0440\u043E\u0432\u0435\u0440\u0438\u0442\u044C \u043F\u043E\u0432\u0442\u043E\u0440\u043D\u043E", "Verify again"),
            () => this.refresh(),
            "plain link wide"
          )
        );
      if (this.goal && !this.blocked && this.interrupted && !["cleanup", "duplicates"].includes(this.interrupted) && same([...this.goal].sort(), ids(a).sort())) {
        this.card.append(
          button(
            t("\u041F\u0440\u043E\u0434\u043E\u043B\u0436\u0438\u0442\u044C", "Resume"),
            async () => {
              const goal = this.goal, op = this.interrupted;
              await this.refresh();
              if (this.goal && this.ready && same([...goal].sort(), ids(this.a).sort()))
                this.preview(
                  restore(this.a, goal),
                  op,
                  true,
                  t(
                    "\u041F\u0440\u043E\u0434\u043E\u043B\u0436\u0435\u043D\u0438\u0435 \u043F\u0440\u0435\u0440\u0432\u0430\u043D\u043D\u043E\u0439 \u043E\u043F\u0435\u0440\u0430\u0446\u0438\u0438",
                    "Resume interrupted operation"
                  )
                );
            },
            "wide"
          )
        );
      }
      if (this.tone === "good" && !this.blocked)
        this.card.append(
          button(
            t("\u0412\u0435\u0440\u043D\u0443\u0442\u044C \u043F\u0440\u0435\u0436\u043D\u0438\u0439 \u043F\u043E\u0440\u044F\u0434\u043E\u043A", "Undo sort"),
            () => this.history(),
            "plain link wide"
          )
        );
      if (full) {
        const links = box("row issues");
        for (const op of ["cleanup", "duplicates"]) {
          const list = candidates(a, op);
          if (list.length)
            links.append(
              button(
                this.msg(op) + " \xB7 " + list.length,
                () => this.cleanup(op),
                "plain warn"
              )
            );
        }
        if (links.childElementCount) this.card.append(links);
      }
      const tools = box(
        "row tools",
        button(
          t("\u042D\u043A\u0441\u043F\u043E\u0440\u0442", "Export"),
          () => this.exportDialog(),
          "plain",
          "download"
        ),
        button(t("\u0418\u0441\u0442\u043E\u0440\u0438\u044F", "History"), () => this.history(), "plain", "history")
      );
      if (full) tools.append(refresh);
      this.card.append(tools);
      if (focused && !this.dialog.open)
        Array.from(this.card.querySelectorAll("button,select")).find(
          (b) => (b.getAttribute("aria-label") || b.textContent) === focused
        )?.focus({ preventScroll: true });
    }
    custom() {
      const t = this.t, s = this.s, min = input("number", s.min), max = input("number", s.max || 60, 1);
      const save2 = button(
        t("\u041F\u0440\u0438\u043C\u0435\u043D\u0438\u0442\u044C", "Apply"),
        () => {
          max.setCustomValidity(
            min.valueAsNumber > max.valueAsNumber ? t("\u0423\u0432\u0435\u043B\u0438\u0447\u044C\u0442\u0435 \u0432\u0435\u0440\u0445\u043D\u044E\u044E \u0433\u0440\u0430\u043D\u0438\u0446\u0443", "Increase maximum") : ""
          );
          if (!min.reportValidity() || !max.reportValidity()) return;
          s.min = min.valueAsNumber;
          s.max = max.valueAsNumber;
          this.dialog.close();
          this.persist();
        },
        "primary"
      );
      this.show(
        t("\u0421\u0432\u043E\u0439 \u0434\u0438\u0430\u043F\u0430\u0437\u043E\u043D", "Custom range"),
        field(t("\u041E\u0442, \u043C\u0438\u043D", "Min, minutes"), min),
        field(t("\u0414\u043E, \u043C\u0438\u043D", "Max, minutes"), max),
        this.footer(save2)
      );
    }
    settings(s = { ...this.s }) {
      const t = this.t;
      const locale = select(
        t("\u042F\u0437\u044B\u043A", "Language"),
        [
          ["auto", t("\u0410\u0432\u0442\u043E\u043C\u0430\u0442\u0438\u0447\u0435\u0441\u043A\u0438", "Automatic")],
          ["ru", "\u0420\u0443\u0441\u0441\u043A\u0438\u0439"],
          ["en", "English"]
        ],
        s.lang
      );
      const local = input("checkbox", this.local);
      const toggle = (key, label) => {
        const c = input("checkbox", s[key]);
        c.onchange = () => s[key] = c.checked;
        return field(label, c);
      };
      const advanced = el("details"), delay = input("number", s.delay, 100, 5e3), batch = input("number", s.batch, 1, 100);
      advanced.append(
        el("summary", t("\u0420\u0430\u0441\u0448\u0438\u0440\u0435\u043D\u043D\u044B\u0435 \u043D\u0430\u0441\u0442\u0440\u043E\u0439\u043A\u0438", "Advanced")),
        field(
          t("\u041F\u0430\u0443\u0437\u0430 \u043C\u0435\u0436\u0434\u0443 \u0434\u0435\u0439\u0441\u0442\u0432\u0438\u044F\u043C\u0438, \u043C\u0441", "Delay between batches, ms"),
          delay
        ),
        field(t("\u0414\u0435\u0439\u0441\u0442\u0432\u0438\u0439 \u0432 \u0437\u0430\u043F\u0440\u043E\u0441\u0435", "Actions per request"), batch),
        el(
          "small",
          t(
            "\u041F\u0440\u0438 \u043D\u0435\u043F\u043E\u043B\u043D\u043E\u043C \u0441\u043F\u0438\u0441\u043A\u0435 \u0437\u0430\u043F\u0438\u0441\u044C \u0437\u0430\u043F\u0440\u0435\u0449\u0435\u043D\u0430.",
            "Incomplete lists cannot be modified."
          )
        )
      );
      const diagnostics = el("details");
      diagnostics.append(
        el("summary", t("\u0414\u0438\u0430\u0433\u043D\u043E\u0441\u0442\u0438\u043A\u0430", "Diagnostics")),
        el("pre", this.logs() || "\u2014"),
        button(t("\u041A\u043E\u043F\u0438\u0440\u043E\u0432\u0430\u0442\u044C \u0436\u0443\u0440\u043D\u0430\u043B", "Copy log"), () => this.copy(this.logs()))
      );
      const clearData = button(
        t("\u0423\u0434\u0430\u043B\u0438\u0442\u044C \u043B\u043E\u043A\u0430\u043B\u044C\u043D\u044B\u0435 \u0434\u0430\u043D\u043D\u044B\u0435", "Clear local data"),
        () => this.show(
          t("\u041E\u0447\u0438\u0441\u0442\u0438\u0442\u044C \u0434\u0430\u043D\u043D\u044B\u0435?", "Clear data?"),
          el(
            "p",
            t(
              "\u0418\u0441\u0442\u043E\u0440\u0438\u044F \u0438 \u043D\u0430\u0441\u0442\u0440\u043E\u0439\u043A\u0438 \u0432\u0441\u0435\u0445 \u043F\u043B\u0435\u0439\u043B\u0438\u0441\u0442\u043E\u0432 \u0431\u0443\u0434\u0443\u0442 \u0443\u0434\u0430\u043B\u0435\u043D\u044B.",
              "History and preferences for all lists will be deleted."
            )
          ),
          this.footer(
            button(
              t("\u0423\u0434\u0430\u043B\u0438\u0442\u044C", "Delete"),
              async () => {
                try {
                  await clear();
                } catch {
                  this.dialog.append(el("p", this.msg("storage"), "error"));
                  return;
                }
                this.goal = null;
                this.s = { ...defaults };
                this.local = false;
                sessionStorage.removeItem(logKey);
                this.message = "";
                this.tone = "";
                this.dialog.close();
                this.render();
              },
              "danger"
            )
          )
        ),
        "plain error"
      );
      const commit = button(
        t("\u0421\u043E\u0445\u0440\u0430\u043D\u0438\u0442\u044C", "Save"),
        () => {
          if (!batch.checkValidity() || !delay.checkValidity()) {
            advanced.open = true;
            batch.reportValidity();
            delay.reportValidity();
            return;
          }
          if (locale.value !== this.s.lang) {
            this.message = "";
            this.tone = "";
          }
          this.s = {
            ...s,
            lang: locale.value,
            batch: batch.valueAsNumber,
            delay: delay.valueAsNumber
          };
          this.local = local.checked;
          this.dialog.close();
          this.persist();
        },
        "primary"
      );
      this.show(
        t("\u041D\u0430\u0441\u0442\u0440\u043E\u0439\u043A\u0438", "Settings"),
        field(t("\u042F\u0437\u044B\u043A", "Language"), locale),
        field(
          t(
            "\u041D\u0430\u0441\u0442\u0440\u043E\u0439\u043A\u0438 \u0442\u043E\u043B\u044C\u043A\u043E \u0434\u043B\u044F \u044D\u0442\u043E\u0433\u043E \u043F\u043B\u0435\u0439\u043B\u0438\u0441\u0442\u0430",
            "Use playlist-specific preferences"
          ),
          local
        ),
        toggle(
          "reload",
          t("\u041E\u0431\u043D\u043E\u0432\u043B\u044F\u0442\u044C \u0441\u0442\u0440\u0430\u043D\u0438\u0446\u0443 \u043F\u043E\u0441\u043B\u0435 \u0438\u0437\u043C\u0435\u043D\u0435\u043D\u0438\u0439", "Reload after changes")
        ),
        toggle(
          "fixed",
          t(
            "\u041E\u0441\u0442\u0430\u0432\u0438\u0442\u044C \u0432\u0438\u0434\u0435\u043E \u0432\u043D\u0435 \u0434\u0438\u0430\u043F\u0430\u0437\u043E\u043D\u0430 \u043D\u0430 \u043C\u0435\u0441\u0442\u0430\u0445",
            "Keep out-of-range videos in place"
          )
        ),
        toggle(
          "unknownFixed",
          t(
            "\u041D\u0435 \u043F\u0435\u0440\u0435\u043C\u0435\u0449\u0430\u0442\u044C \u0432\u0438\u0434\u0435\u043E \u0431\u0435\u0437 \u0434\u043B\u0438\u0442\u0435\u043B\u044C\u043D\u043E\u0441\u0442\u0438 \u0438 \u043D\u0435\u0434\u043E\u0441\u0442\u0443\u043F\u043D\u044B\u0435",
            "Keep unavailable and untimed videos in place"
          )
        ),
        el(
          "small",
          t(
            "\u041E\u0441\u0442\u0430\u043B\u044C\u043D\u044B\u0435 \u0432\u0438\u0434\u0435\u043E \u043F\u043E\u043F\u0430\u0434\u0430\u044E\u0442 \u0432 \u043A\u043E\u043D\u0435\u0446. \u041F\u0440\u0438 \u0440\u0430\u0432\u043D\u043E\u0439 \u0434\u043B\u0438\u0442\u0435\u043B\u044C\u043D\u043E\u0441\u0442\u0438 \u043F\u043E\u0440\u044F\u0434\u043E\u043A \u0441\u043E\u0445\u0440\u0430\u043D\u044F\u0435\u0442\u0441\u044F.",
            "Other excluded videos move to the end. Ties retain their order."
          )
        ),
        advanced,
        diagnostics,
        clearData,
        this.footer(
          button(t("\u0421\u0431\u0440\u043E\u0441\u0438\u0442\u044C", "Reset"), () => this.settings({ ...defaults })),
          commit
        )
      );
    }
    statistics() {
      const t = this.t, d = stats(this.a);
      const bars = box("bars");
      d.bins.forEach((n, i) => {
        const label = ["< 5", "5\u201315", "15\u201330", "30\u201360", "60+"][i] + t(" \u043C\u0438\u043D", " min");
        const p = el("progress");
        p.max = Math.max(1, ...d.bins);
        p.value = n;
        p.setAttribute("aria-label", label);
        bars.append(el("span", label), p, el("span", String(n)));
      });
      const speed = select(
        t("\u0421\u043A\u043E\u0440\u043E\u0441\u0442\u044C", "Speed"),
        [1, 1.25, 1.5, 1.75, 2].map((n) => [String(n), n + "\xD7"]),
        "1"
      );
      const time = el("strong", clock(d.total));
      speed.onchange = () => time.textContent = clock(Math.round(d.total / Number(speed.value)));
      this.show(
        t("\u0421\u0442\u0430\u0442\u0438\u0441\u0442\u0438\u043A\u0430", "Statistics"),
        line(
          t("\u0418\u0437\u0432\u0435\u0441\u0442\u043D\u0430 \u0434\u043B\u0438\u0442\u0435\u043B\u044C\u043D\u043E\u0441\u0442\u044C", "Timed videos"),
          d.n + " / " + this.a.length
        ),
        bars,
        line(t("\u0421\u0440\u0435\u0434\u043D\u044F\u044F", "Average"), clock(d.avg)),
        line(t("\u041C\u0435\u0434\u0438\u0430\u043D\u0430", "Median"), clock(d.median)),
        line(
          t("\u041C\u0438\u043D\u0438\u043C\u0443\u043C / \u043C\u0430\u043A\u0441\u0438\u043C\u0443\u043C", "Shortest / longest"),
          d.n ? clock(d.min) + " / " + clock(d.max) : "\u2014"
        ),
        box("row", field(t("\u0421\u043A\u043E\u0440\u043E\u0441\u0442\u044C", "Speed"), speed), time)
      );
    }
    async copy(text) {
      try {
        await navigator.clipboard.writeText(text);
        this.dialog.close();
        this.notify(this.t("\u2713 \u0421\u043A\u043E\u043F\u0438\u0440\u043E\u0432\u0430\u043D\u043E", "\u2713 Copied"));
        this.render();
      } catch {
        this.dialog.append(
          el(
            "p",
            this.t("\u041D\u0435\u0442 \u0434\u043E\u0441\u0442\u0443\u043F\u0430 \u043A \u0431\u0443\u0444\u0435\u0440\u0443 \u043E\u0431\u043C\u0435\u043D\u0430", "Clipboard unavailable"),
            "error"
          )
        );
      }
    }
    download(format, a = this.a) {
      const file = new Blob([serialize(a, format, this.id)], {
        type: {
          csv: "text/csv",
          json: "application/json",
          md: "text/markdown"
        }[format] || "text/plain"
      });
      const link = el("a");
      link.href = URL.createObjectURL(file);
      link.download = "yt-sort_" + this.id + "_" + (/* @__PURE__ */ new Date()).toISOString().slice(0, 10) + "." + format;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 3e4);
    }
    exportDialog() {
      const t = this.t;
      const format = select(
        t("\u0424\u043E\u0440\u043C\u0430\u0442", "Format"),
        [
          ["csv", "CSV \xB7 Excel"],
          ["json", "JSON"],
          ["txt", t("TXT \xB7 \u0441\u0441\u044B\u043B\u043A\u0438", "TXT \xB7 links")],
          ["md", "Markdown"]
        ],
        "csv"
      );
      this.show(
        t("\u042D\u043A\u0441\u043F\u043E\u0440\u0442", "Export"),
        el(
          "p",
          this.a.length + t(" \u0432\u0438\u0434\u0435\u043E \xB7 \u0442\u0435\u043A\u0443\u0449\u0438\u0439 \u0441\u043D\u0438\u043C\u043E\u043A", " videos \xB7 current snapshot")
        ),
        field(t("\u0424\u043E\u0440\u043C\u0430\u0442", "Format"), format),
        this.footer(
          button(
            t("\u0421\u043A\u043E\u043F\u0438\u0440\u043E\u0432\u0430\u0442\u044C \u0441\u043F\u0438\u0441\u043E\u043A", "Copy list"),
            () => this.copy(serialize(this.a, "copy", this.id))
          ),
          button(
            t("\u0421\u043A\u0430\u0447\u0430\u0442\u044C", "Download"),
            () => {
              this.download(format.value);
              this.dialog.close();
            },
            "primary"
          )
        )
      );
    }
    preview(target, op, show = true, note = "") {
      const t = this.t, a = this.a, keys = ids(a), goal = ids(target);
      if (same(keys, goal)) {
        this.dialog.close();
        this.notify(
          t(
            "\u2713 \u041F\u043E\u0440\u044F\u0434\u043E\u043A \u0443\u0436\u0435 \u043F\u0440\u0430\u0432\u0438\u043B\u044C\u043D\u044B\u0439. \u0418\u0437\u043C\u0435\u043D\u0435\u043D\u0438\u044F \u043D\u0435 \u043D\u0443\u0436\u043D\u044B.",
            "\u2713 Already in order. No changes needed."
          )
        );
        this.render();
        return;
      }
      if (!show) {
        void this.run(op, target);
        return;
      }
      const positions = new Map(keys.map((key, i) => [key, i + 1]));
      const changed = target.filter((v, i) => v.key !== keys[i]).length;
      const rows = pageList(
        target,
        (v, i) => line(
          positions.get(v.key) + " \u2192 " + (i + 1) + " \xB7 " + (v.title || v.id || "\u2014"),
          v.seconds === null ? "\u2014" : clock(v.seconds)
        ),
        t("\u041F\u043E\u043A\u0430\u0437\u0430\u0442\u044C \u0435\u0449\u0451", "Show more")
      );
      this.show(
        this.msg(op),
        el(
          "p",
          note || this.rangeLabel() + " \xB7 " + (this.s.desc ? t("\u0421\u043D\u0430\u0447\u0430\u043B\u0430 \u0434\u043B\u0438\u043D\u043D\u044B\u0435", "Longest first") : t("\u0421\u043D\u0430\u0447\u0430\u043B\u0430 \u043A\u043E\u0440\u043E\u0442\u043A\u0438\u0435", "Shortest first"))
        ),
        line(
          t("\u0418\u0437\u043C\u0435\u043D\u044F\u0442 \u043F\u043E\u0437\u0438\u0446\u0438\u044E", "Changing position"),
          changed + " / " + a.length
        ),
        line(
          t("\u041F\u0435\u0440\u0435\u043C\u0435\u0449\u0435\u043D\u0438\u0439", "Moves"),
          this.dom ? "\u2014" : String(moves(keys, goal).length)
        ),
        el(
          "p",
          t(
            "\u0411\u044B\u043B\u043E \u2192 \u0441\u0442\u0430\u043D\u0435\u0442. \u041F\u0435\u0440\u0435\u0434 \u0437\u0430\u043F\u0438\u0441\u044C\u044E \u0441\u043E\u0445\u0440\u0430\u043D\u0438\u043C \u0442\u0435\u043A\u0443\u0449\u0438\u0439 \u043F\u043E\u0440\u044F\u0434\u043E\u043A.",
            "Before \u2192 after. The current order will be saved first."
          ),
          "muted"
        ),
        rows,
        this.footer(
          button(
            t("\u041F\u0440\u0438\u043C\u0435\u043D\u0438\u0442\u044C", "Apply order"),
            () => this.run(op, target),
            "primary"
          )
        )
      );
    }
    async history() {
      const t = this.t;
      const entries = await historyFor(this.id).catch(() => null);
      if (!entries) {
        this.notify(this.msg("storage"), "error");
        this.render();
        return;
      }
      if (!this.host.isConnected || this.busy) return;
      const rows = box("scroll");
      for (const entry of entries) {
        const target = restore(this.a, entry.keys);
        const title = new Date(entry.at).toLocaleString(this.ru() ? "ru" : "en") + " \xB7 " + entry.keys.length;
        const old = new Set(entry.keys), added = this.a.filter((v) => !old.has(v.key)).length, missing = old.size - this.a.length + added;
        const b = button(
          t("\u0412\u0435\u0440\u043D\u0443\u0442\u044C", "Restore"),
          () => this.preview(
            target,
            "restore",
            true,
            t(
              "\u041D\u043E\u0432\u044B\u0445 \u0437\u0430\u043F\u0438\u0441\u0435\u0439 \u043D\u0430 \u0441\u0432\u043E\u0438\u0445 \u043C\u0435\u0441\u0442\u0430\u0445 \u2014 ",
              "New entries kept in place \u2014 "
            ) + added + t(". \u041F\u0440\u043E\u043F\u0443\u0449\u0435\u043D\u043E \u0443\u0434\u0430\u043B\u0451\u043D\u043D\u044B\u0445 \u2014 ", ". Missing entries skipped \u2014 ") + missing
          )
        );
        b.disabled = !!this.blocked || same(ids(target), ids(this.a));
        rows.append(
          el("p", title),
          box(
            "line",
            el("small", this.msg(entry.operation) + " \xB7 " + entry.range),
            b
          )
        );
      }
      this.show(
        t("\u0418\u0441\u0442\u043E\u0440\u0438\u044F \u043F\u043E\u0440\u044F\u0434\u043A\u0430", "Order history"),
        el(
          "p",
          t(
            "\u0414\u043E \u043F\u044F\u0442\u0438 \u043A\u043E\u043F\u0438\u0439 \u0437\u0430 30 \u0434\u043D\u0435\u0439. \u0423\u0434\u0430\u043B\u0451\u043D\u043D\u044B\u0435 \u0437\u0430\u043F\u0438\u0441\u0438 \u043D\u0435 \u0432\u043E\u0441\u0441\u0442\u0430\u043D\u0430\u0432\u043B\u0438\u0432\u0430\u044E\u0442\u0441\u044F.",
            "Up to five snapshots for 30 days. Deleted entries cannot be restored."
          ),
          "muted"
        ),
        entries.length ? rows : el("p", t("\u0417\u0434\u0435\u0441\u044C \u043F\u043E\u044F\u0432\u044F\u0442\u0441\u044F \u0440\u0435\u0437\u0435\u0440\u0432\u043D\u044B\u0435 \u043A\u043E\u043F\u0438\u0438", "No snapshots yet"))
      );
    }
    cleanup(op) {
      const t = this.t, dup = op === "duplicates", list = candidates(this.a, op), selected = /* @__PURE__ */ new Set();
      const positions = new Map(this.a.map((v, i) => [v.key, i + 1]));
      const remove = button(
        "",
        () => this.run(
          op,
          this.a.filter((v) => !selected.has(v.key))
        ),
        "danger"
      );
      const available = !this.blocked && !this.dom;
      const update = () => {
        remove.textContent = t("\u0423\u0434\u0430\u043B\u0438\u0442\u044C ", "Remove ") + selected.size + " / " + list.length;
        remove.disabled = !available || !selected.size;
      };
      const rows = box("scroll");
      const render = () => {
        rows.replaceChildren(
          pageList(
            list,
            (v) => {
              const check2 = input("checkbox", selected.has(v.key));
              check2.disabled = !available;
              check2.onchange = () => {
                if (check2.checked) selected.add(v.key);
                else selected.delete(v.key);
                if (dup && list.filter((x) => x.id === v.id).every((x) => selected.has(x.key))) {
                  check2.checked = false;
                  selected.delete(v.key);
                }
                update();
              };
              const label = el("label"), title = el(
                "span",
                "#" + positions.get(v.key) + " " + (v.title || v.id || "\u2014")
              );
              title.append(el("small", dup ? v.id : this.msg(v.reason)));
              label.append(check2, title);
              return label;
            },
            t("\u041F\u043E\u043A\u0430\u0437\u0430\u0442\u044C \u0435\u0449\u0451", "Show more")
          )
        );
        update();
      };
      render();
      const actions = box("row");
      if (available) {
        if (dup)
          for (const last of [false, true])
            actions.append(
              button(
                last ? t("\u041E\u0441\u0442\u0430\u0432\u0438\u0442\u044C \u043F\u043E\u0441\u043B\u0435\u0434\u043D\u0438\u0435", "Keep last") : t("\u041E\u0441\u0442\u0430\u0432\u0438\u0442\u044C \u043F\u0435\u0440\u0432\u044B\u0435", "Keep first"),
                () => {
                  selected.clear();
                  const seen = /* @__PURE__ */ new Set();
                  for (const v of last ? [...list].reverse() : list) {
                    if (seen.has(v.id)) selected.add(v.key);
                    seen.add(v.id);
                  }
                  render();
                }
              )
            );
        else
          actions.append(
            button(t("\u0412\u044B\u0431\u0440\u0430\u0442\u044C \u0443\u0434\u0430\u043B\u0451\u043D\u043D\u044B\u0435", "Select deleted"), () => {
              selected.clear();
              for (const v of list)
                if (v.reason === "deleted") selected.add(v.key);
              render();
            })
          );
      }
      this.show(
        this.msg(op),
        el(
          "p",
          available ? t(
            "\u0423\u0434\u0430\u043B\u0435\u043D\u0438\u0435 \u0438\u0437 \u043F\u043B\u0435\u0439\u043B\u0438\u0441\u0442\u0430 \u043D\u0435\u043E\u0431\u0440\u0430\u0442\u0438\u043C\u043E. \u041F\u0440\u043E\u0432\u0435\u0440\u044C\u0442\u0435 \u0432\u044B\u0431\u0440\u0430\u043D\u043D\u044B\u0435 \u0437\u0430\u043F\u0438\u0441\u0438.",
            "Removal from this playlist cannot be undone. Review your selection."
          ) : this.dom ? t(
            "\u041E\u0447\u0438\u0441\u0442\u043A\u0430 \u0442\u0440\u0435\u0431\u0443\u0435\u0442 \u0441\u043E\u0435\u0434\u0438\u043D\u0435\u043D\u0438\u044F \u0441 YouTube",
            "Connect to YouTube to remove videos"
          ) : this.msg("readonly"),
          "warn"
        ),
        actions,
        rows,
        button(
          t("\u0421\u043E\u0445\u0440\u0430\u043D\u0438\u0442\u044C \u0441\u043F\u0438\u0441\u043E\u043A", "Save list"),
          () => this.download("json", list),
          "plain link"
        ),
        this.footer(remove)
      );
    }
    tick = (stage, n = 0, total = 0) => {
      if (["sorting", "retry", "removing", "drag"].includes(stage))
        this.didWrite = true;
      const text = this.msg(stage);
      if (this.lastStage !== stage) {
        this.started = Date.now();
        this.log(text);
        this.lastStage = stage;
      }
      this.status.replaceChildren(
        el("span", text + (total ? " \xB7 " + n + " / " + total : ""))
      );
      const progress = el("progress");
      progress.setAttribute("aria-label", text);
      if (total) {
        progress.max = total;
        progress.value = n;
      }
      this.status.append(progress);
      const elapsed = Date.now() - this.started;
      if (n > 0 && n < total && elapsed > 3e3 && stage !== "drag")
        this.status.append(
          el(
            "small",
            "\u2248 " + this.duration(Math.round(elapsed / 1e3 * (total - n) / n))
          )
        );
    };
    async run(op, target) {
      if (this.busy || !this.ready || !this.host.isConnected) return;
      this.dialog.close();
      clearTimeout(this.reloadTimer);
      this.busy = true;
      this.tone = "";
      this.lastStage = "";
      this.didWrite = false;
      this.goal = ids(target);
      this.interrupted = op;
      this.control = new AbortController();
      const signal = this.control.signal;
      this.render();
      const t = this.t, removing = op === "cleanup" || op === "duplicates";
      const details = this.rangeLabel() + " \xB7 " + (this.s.desc ? t("\u0414\u043B\u0438\u043D\u043D\u044B\u0435", "Longest first") : t("\u041A\u043E\u0440\u043E\u0442\u043A\u0438\u0435", "Shortest first"));
      try {
        const before = this.a.length;
        const result = await apply(
          this.id,
          signal,
          this.s,
          op,
          this.a,
          target,
          this.dom,
          details,
          this.tick
        );
        check(this.id, signal);
        this.a = result;
        this.goal = null;
        const text = removing ? t("\u2713 \u0423\u0434\u0430\u043B\u0435\u043D\u043E \u0438 \u043F\u0440\u043E\u0432\u0435\u0440\u0435\u043D\u043E \xB7 ", "\u2713 Removed and verified \xB7 ") + (before - result.length) : t("\u2713 \u041F\u043E\u0440\u044F\u0434\u043E\u043A \u043F\u043E\u0434\u0442\u0432\u0435\u0440\u0436\u0434\u0451\u043D \xB7 ", "\u2713 Order verified \xB7 ") + result.length;
        this.notify(text, removing ? "removed" : "good");
        if (this.s.reload) {
          this.reloadTimer = window.setTimeout(() => {
            if (panel !== this || listId() !== this.id || this.busy || this.dialog.open || this.message !== text)
              return;
            sessionStorage.setItem(
              "yt-sort:result",
              JSON.stringify({
                id: this.id,
                count: removing ? before - result.length : result.length,
                at: Date.now(),
                removing
              })
            );
            location.reload();
          }, 2600);
        }
      } catch (e) {
        const key = signal.aborted ? "stop" : e.message;
        const maybeChanged = this.didWrite || key === "verify";
        this.notify(
          this.msg(key) + (maybeChanged ? t(" \u0412\u043E\u0437\u043C\u043E\u0436\u043D\u044B \u0447\u0430\u0441\u0442\u0438\u0447\u043D\u044B\u0435 \u0438\u0437\u043C\u0435\u043D\u0435\u043D\u0438\u044F.", " Changes may be partial.") : ""),
          "error"
        );
        this.log(key);
        if (key === "verify" && !this.dom) this.ready = false;
        if (!maybeChanged) this.goal = null;
        if (!signal.aborted && !this.dom && !["verify", "limit", "storage", "login"].includes(key)) {
          try {
            this.a = await read(this.id, signal, removing);
          } catch {
            this.ready = false;
          }
        }
      } finally {
        this.busy = false;
        this.render();
      }
    }
  };
  var panel;
  function mount() {
    const id = listId();
    if (panel && panel.id !== id) {
      panel.dispose();
      panel = void 0;
    }
    if (!id) return;
    if (panel?.host.isConnected) {
      panel.theme();
      if (!panel.busy && panel.ready && panel.blocked !== "partial" && panel.blocked !== access() && !panel.dialog.open)
        panel.render();
      return;
    }
    const slot = findMountPoint();
    if (!slot?.el) return;
    if (!panel && document.querySelector(".sort-playlist-wrapper")) return;
    const existing = !!panel;
    panel ??= new Panel(id);
    if (slot.mode === "append") slot.el.append(panel.host);
    else slot.el.after(panel.host);
    if (!existing) void panel.start();
  }
  if (!("__ytSortLoaded" in window)) {
    Object.assign(window, { __ytSortLoaded: true });
    mount();
    const schedule = () => setTimeout(mount, 80);
    document.addEventListener("yt-navigate-finish", schedule);
    window.addEventListener("popstate", schedule);
    window.addEventListener("pagehide", () => panel?.control.abort());
    new MutationObserver(() => panel?.theme()).observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["dark"]
    });
    setInterval(() => {
      if (panel || listId()) mount();
    }, 1400);
  }
})();
