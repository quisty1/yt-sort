import { test } from "node:test";
import assert from "node:assert/strict";
import {
  backup,
  historyFor,
  save,
  load,
  defaults,
  clear,
} from "../src/store.ts";
function storage() {
  const data = {};
  return Object.assign(data, {
    getItem: (k) => data[k],
    setItem: (k, v) => (data[k] = v),
    removeItem: (k) => delete data[k],
  });
}
globalThis.localStorage = storage();
globalThis.sessionStorage = storage();
test("playlist preferences override global options and can be reset", async () => {
  await save("A", { ...defaults, lang: "ru" }, false);
  await save("B", { ...defaults, min: 5, desc: true }, true);
  assert.equal((await load("A")).s.lang, "ru");
  assert.equal((await load("B")).s.min, 5);
  assert.equal((await load("C")).s.min, 0);
  await clear();
  assert.deepEqual((await load("B")).s, defaults);
});
test("history is bounded, expires and is isolated by playlist", async () => {
  for (let i = 0; i < 8; i++)
    await backup("WL", {
      at: Date.now(),
      keys: [String(i)],
      operation: "sort",
      range: "All",
    });
  const history = await historyFor("WL");
  assert.equal(history.length, 5);
  assert.deepEqual(history[0].keys, ["7"]);
  assert.deepEqual(await historyFor("other"), []);
  localStorage.setItem(
    "yt-sort:history:other",
    JSON.stringify([{ at: Date.now() - 31 * 86400000, keys: ["a"] }]),
  );
  assert.deepEqual(await historyFor("other"), []);
  await clear();
  assert.deepEqual(await historyFor("WL"), []);
});
