import { chromium } from "playwright";
import { resolve } from "node:path";
import assert from "node:assert/strict";
const dir = resolve("extension");
const context = await chromium.launchPersistentContext("", {
  channel: "chromium",
  executablePath: process.env.CHROME_BIN,
  headless: true,
  args: ["--disable-extensions-except=" + dir, "--load-extension=" + dir],
  viewport: { width: 660, height: 740 },
});
const p = context.pages()[0] || (await context.newPage());
p.setDefaultTimeout(process.env.CI ? 10000 : 4000);
const errors = [];
p.on("pageerror", (e) => errors.push(e.message));
let videos = Array.from({ length: 128 }, (_, i) => ({
  videoId: i === 8 ? "v7" : "v" + i,
  setVideoId: "s" + i,
  title: {
    simpleText:
      i === 0
        ? "[Deleted video]"
        : i === 1
          ? "[Private video]"
          : i === 2
            ? "[Deleted video]"
            : "Travel diary " + i,
  },
  isPlayable: i >= 2,
  lengthSeconds: String(1300 - 10 * i),
}));
let writes = 0,
  mode = "",
  failure = false;
const keys = () => videos.map((v) => v.setVideoId);
const start = keys();
const header =
  '<ytd-playlist-header-renderer><div id="actions"></div></ytd-playlist-header-renderer>';
const url = "https://www.youtube.com/playlist?list=WL&ytsort=1";
await context.addCookies([{ name: "SAPISID", value: "fake", url }]);
await context.route("**/*", async (route) => {
  const req = route.request();
  if (req.isNavigationRequest())
    return route.fulfill({
      contentType: "text/html",
      body: `<!doctype html><html lang=ru dark><style>body{background:#121212}main{width:320px;margin:auto}#actions{height:1px}#reorder{display:block;height:1px}</style><main>${header}</main><ytd-playlist-video-renderer><yt-icon id=reorder></yt-icon></ytd-playlist-video-renderer><script>window.ytcfg={data_:{INNERTUBE_CONTEXT:{}}}</script>`,
    });
  if (!req.url().includes("/youtubei/")) return route.abort();
  const body = req.postDataJSON();
  if (body.actions) {
    writes++;
    for (const a of body.actions) {
      const i = keys().indexOf(a.setVideoId);
      assert(i >= 0);
      const [v] = videos.splice(i, 1);
      if (a.action === "ACTION_MOVE_VIDEO_AFTER")
        videos.splice(keys().indexOf(a.movedSetVideoIdPredecessor) + 1, 0, v);
    }
    if (mode === "partial" || mode === "offline") failure = true;
    return route.fulfill({ json: { status: "STATUS_SUCCEEDED" } });
  }
  if (failure && mode === "offline") return route.abort();
  const items = failure ? videos.slice(0, 1) : videos;
  const rows = (body.continuation ? items.slice(80) : items.slice(0, 80)).map(
    (playlistVideoRenderer) => ({ playlistVideoRenderer }),
  );
  if (!body.continuation && items.length > 80)
    rows.push({
      continuationItemRenderer: {
        continuationEndpoint: { continuationCommand: { token: "next" } },
      },
    });
  return route.fulfill({
    json: {
      playlistHeaderRenderer:
        mode === "noHeader"
          ? undefined
          : {
              numVideosText: { simpleText: videos.length + " видео" },
            },
      playlistVideoListRenderer: { contents: rows },
    },
  });
});
const card = p.locator(".sort-playlist-wrapper");
const click = (name) => p.getByRole("button", { name, exact: true }).click();
const visible = (text) => p.getByText(text, { exact: false }).first().waitFor();
const shot = async (name, dialog = false) => {
  if (!process.env.SHOTS) return;
  await p.waitForTimeout(250);
  await (dialog ? p.locator("dialog") : card).screenshot({
    path: resolve(process.env.SHOTS, name + ".png"),
  });
};
try {
  // A cold browser can open the first page before it has registered the
  // extension's content scripts, so reload until the panel is mounted.
  await p.goto(url);
  for (let i = 0; ; i++) {
    const mounted = await card
      .waitFor({ state: "attached", timeout: 2000 })
      .then(() => true)
      .catch(() => false);
    if (mounted) break;
    assert(i < 7, "The extension did not load in Chromium");
    await p.reload();
  }
  await visible("Сортировать");
  await p.waitForTimeout(900);
  assert.equal(writes, 0);
  await shot("panel");
  const tip = p.locator(".sort-playlist-wrapper .tip");
  await p.getByRole("button", { name: "Настройки" }).hover();
  await tip.getByText("Настройки", { exact: true }).waitFor();
  await p.getByRole("button", { name: "Сортировать", exact: true }).hover();
  await tip.getByText("Сразу переставить").waitFor();
  if (process.env.SHOTS)
    await p.screenshot({ path: resolve(process.env.SHOTS, "tip.png") });
  await click("Настройки");
  await p.getByLabel("Обновлять страницу").uncheck();
  await p.getByRole("button", { name: "Сбросить" }).hover();
  await tip.getByText("Вернуть настройки").waitFor();
  if (process.env.SHOTS)
    await p.screenshot({ path: resolve(process.env.SHOTS, "tip-dialog.png") });
  await shot("settings", true);
  await click("Сохранить");
  await p.getByRole("combobox", { name: "Длительность" }).selectOption("1");
  await visible("Подходит");
  await click("Компактно");
  await p.reload();
  await visible("Сортировать");
  assert.equal(await p.getByRole("combobox").inputValue(), "1");
  await click("Подробнее");
  await p.getByRole("combobox", { name: "Длительность" }).selectOption("0");
  await click("Свернуть");
  await click("Развернуть");
  await p.locator("main").evaluate((e) => (e.style.width = "230px"));
  assert(
    await card
      .locator("section")
      .evaluate((el) => el.scrollWidth <= el.clientWidth),
  );
  await shot("narrow");
  await p.locator("main").evaluate((e) => (e.style.width = "320px"));
  await click("Статистика");
  await shot("stats", true);
  await p.keyboard.press("Escape");
  await click("Недоступные видео · 2");
  assert.equal(await p.locator("dialog input:checked").count(), 0);
  await shot("cleanup", true);
  await p.keyboard.press("Escape");
  // A video added elsewhere is only visible on the second API page.
  videos.push({
    ...videos[3],
    videoId: "new",
    setVideoId: "added",
    lengthSeconds: "5",
  });
  start.push("added");
  await click("Сортировать");
  assert.equal(await p.locator("dialog[open]").count(), 0);
  await visible("Порядок подтверждён");
  assert.deepEqual(keys(), [...start.slice(2).reverse(), ...start.slice(0, 2)]);
  await click("История");
  await click("Вернуть");
  await click("Применить");
  await visible("Порядок подтверждён");
  assert.deepEqual(keys(), start);
  await click("Недоступные видео · 2");
  await click("Выбрать удалённые");
  videos[0].isPlayable = true;
  const count = writes;
  await click("Удалить 1 / 2");
  await visible("Плейлист изменился");
  assert.equal(count, writes);
  videos[0].isPlayable = false;
  await click("Обновить данные");
  await click("Недоступные видео · 2");
  await click("Выбрать удалённые");
  await click("Удалить 1 / 2");
  await visible("Удалено и проверено");
  assert.deepEqual(keys(), start.slice(1));
  await click("Повторы · 2");
  await click("Оставить первые");
  await click("Удалить 1 / 2");
  await visible("Удалено и проверено");
  assert(!keys().includes("s8"));
  await click("Экспорт");
  const download = p.waitForEvent("download");
  await click("Скачать");
  assert((await download).suggestedFilename().endsWith(".csv"));
  await p.evaluate(() => {
    document.documentElement.removeAttribute("dark");
    document.documentElement.lang = "en";
    document.body.style.background = "#eee";
  });
  await click("Обновить данные");
  await visible("Sort playlist");
  await shot("light");
  await click("Sort playlist");
  await visible("Sorting");
  await click("Stop");
  await visible("Stopped.");
  await click("Resume");
  await visible("Resume interrupted operation");
  await p.keyboard.press("Escape");
  await visible("Sort playlist");
  for (const scenario of ["partial", "offline"]) {
    mode = scenario;
    await click("Sort playlist");
    await visible("Result unconfirmed");
    assert.equal(await p.getByText("Order verified").count(), 0);
    failure = false;
    mode = "";
    await click("Retry loading");
    await visible("Sort playlist");
    await click(scenario === "partial" ? "Longest first" : "Shortest first");
  }
  await p.evaluate(() => {
    document.querySelector("#reorder").remove();
    history.pushState({}, "", "/playlist?list=other");
    document.dispatchEvent(new Event("yt-navigate-finish"));
  });
  await visible("Read only");
  await p.evaluate(() => {
    const h = document.createElement("yt-icon");
    h.id = "reorder";
    h.style.display = "none";
    document.querySelector("ytd-playlist-video-renderer").append(h);
  });
  await visible("Set YouTube");
  await p.evaluate(
    () => (document.querySelector("#reorder").style.display = "block"),
  );
  await visible("Sort playlist");
  await click("Settings");
  await p.getByLabel("Reload after changes").check();
  await p.getByRole("combobox", { name: "Language" }).selectOption("en");
  await click("Save");
  await click("Shortest first");
  await click("Sort playlist");
  await visible("Order verified");
  await p.waitForEvent("load", { timeout: 6000 });
  await visible("Order verified");
  await visible("Sort playlist");
  // Even when the cached order is correct, check for new entries.
  mode = "noHeader";
  await p.locator("main").evaluate((main, n) => {
    main.insertAdjacentHTML(
      "beforeend",
      `<div class="metadata-stats"><span>${n} videos</span></div>`,
    );
  }, videos.length);
  videos.push({
    ...videos[0],
    videoId: "latest",
    setVideoId: "latest",
    lengthSeconds: "1",
  });
  await click("Sort playlist");
  await visible("Order verified · " + videos.length);
  assert.equal(keys()[0], "latest");
  const sortedWrites = writes;
  await click("Sort playlist");
  await visible("Already in order");
  assert.equal(writes, sortedWrites);
  mode = "";
  await p.locator("main .metadata-stats").evaluate((e) => e.remove());
  await p.evaluate(() => document.querySelector("#reorder").remove());
  await visible("Read only");
  assert.equal(await p.getByText("Sort playlist").count(), 0);
  const writesBefore = writes;
  // On a missing API context the DOM engine must verify each new slot, but
  // cannot attest to a server save.
  await p.evaluate(() => {
    delete window.ytcfg;
    document.querySelector("ytd-playlist-video-renderer").remove();
    const count = document.createElement("div");
    count.className = "metadata-stats";
    const text = document.createElement("span");
    text.textContent = "2 videos";
    count.append(text);
    document.body.append(count);
    let dragged;
    for (const seconds of [20, 10]) {
      const row = document.createElement("ytd-playlist-video-renderer");
      row.data = { setVideoId: String(seconds) };
      const h = document.createElement("yt-icon");
      h.id = "reorder";
      h.addEventListener("dragstart", () => (dragged = row));
      h.addEventListener("drop", () => row.before(dragged));
      const link = document.createElement("a");
      link.id = "thumbnail";
      link.href = "/watch?v=" + seconds;
      const badge = document.createElement("span");
      badge.id = "text";
      badge.textContent = "0:" + seconds;
      link.append(badge);
      row.append(h, link);
      document.body.append(row);
    }
    history.pushState({}, "", "/playlist?list=fallback");
    document.dispatchEvent(new Event("yt-navigate-finish"));
  });
  await visible("Fallback mode");
  await click("Sort playlist");
  await visible("Result unconfirmed");
  assert.equal(await p.locator("#thumbnail").first().innerText(), "0:10");
  assert.equal(writes, writesBefore);
  assert.deepEqual(errors, []);
  console.log("Browser scenarios passed. Mock batches:", writes);
} catch (e) {
  // Annotations are readable without signing in, unlike the job log.
  if (process.env.GITHUB_ACTIONS)
    console.log(
      "::error title=Browser test::" +
        String(e.stack).replaceAll("%", "%25").replaceAll("\n", "%0A"),
    );
  console.log(
    await card
      .locator("section")
      .innerText({ timeout: 500 })
      .catch(() => ""),
    errors,
  );
  throw e;
} finally {
  await context.close();
}
