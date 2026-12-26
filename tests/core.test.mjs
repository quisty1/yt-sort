import { test } from "node:test";
import assert from "node:assert/strict";
import {
  moves,
  order,
  restore,
  ids,
  complete,
  parseCount,
  classify,
  stats,
  serialize,
  duplicates,
} from "../src/core.ts";
const a = [300, 400, 90, 60, 60, null].map((seconds, i) => ({
  seconds,
  key: String(i),
  id: String(i),
  reason: "",
  title: "=" + i,
}));
const o = { min: 0, max: 120, desc: false, fixed: false, unknownFixed: false };
test("stable range, fixed slots, ties, unknown durations", () => {
  assert.deepEqual(ids(order(a, o)), ["3", "4", "2", "0", "1", "5"]);
  assert.deepEqual(ids(order(a, { ...o, fixed: true })), [
    "0",
    "1",
    "3",
    "4",
    "2",
    "5",
  ]);
  assert.deepEqual(ids(order(a, { ...o, desc: true })), [
    "2",
    "3",
    "4",
    "0",
    "1",
    "5",
  ]);
  assert.deepEqual(order([], o), []);
  assert.deepEqual(order([a[0]], o), [a[0]]);
});
test("restore leaves new entries where they are", () =>
  assert.deepEqual(ids(restore(a, ["2", "1", "8", "0"])), [
    "2",
    "1",
    "0",
    "3",
    "4",
    "5",
  ]));
test("playable titles never imply removal", () => {
  for (const title of [
    "[Deleted video]",
    "Private video",
    "Unavailable video",
  ]) {
    assert.equal(classify({ isPlayable: true }, title), "");
    assert.equal(classify({}, title), "");
  }
  assert.equal(classify({ isPlayable: false }, "[Deleted video]"), "deleted");
  assert.equal(classify({ isPlayable: false }, "News"), "unavailable");
});
test("complete snapshots and localized counts", () => {
  assert.equal(parseCount("1 128 видео"), 1128);
  assert.equal(parseCount("1,023 videos"), 1023);
  assert(!complete(a, 7));
  assert(!complete([a[0], a[0]], 2));
  assert(complete(a, 6));
  assert.equal(duplicates([...a, { ...a[0], key: "new" }]).length, 2);
  assert.equal(stats(a).median, 90);
  assert(serialize(a, "csv", "id").includes("'=0"));
});
test("LIS plans over every permutation of seven entries", () => {
  const source = Array.from("abcdefg");
  function perm(prefix, rest) {
    if (rest.length)
      return rest.forEach((k) =>
        perm(
          [...prefix, k],
          rest.filter((x) => x !== k),
        ),
      );
    const live = [...source],
      plan = moves(source, prefix);
    for (const { setVideoId: k, movedSetVideoIdPredecessor: p } of plan) {
      live.splice(live.indexOf(k), 1);
      live.splice(p ? live.indexOf(p) + 1 : 0, 0, k);
    }
    assert.deepEqual(live, prefix);
  }
  perm([], source);
  const big = Array.from({ length: 5000 }, (_, i) => String(i));
  assert.equal(moves(big, [...big.slice(1), big[0]]).length, 1);
  assert.throws(() => moves(["a", "b"], ["a", "a"]));
});
