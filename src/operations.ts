import {
  ids,
  same,
  moves,
  duplicates,
  type Video,
  type Action,
} from "./core.ts";
import { read, check, send, pause, assertWritable } from "./youtube.ts";
import { access, drag, domRead } from "./dom.ts";
import { backup, type Settings } from "./store.ts";
export type Operation = "sort" | "restore" | "cleanup" | "duplicates";
export function candidates(a: Video[], op: Operation) {
  return op === "duplicates" ? duplicates(a) : a.filter((v) => v.reason);
}
function canRemove(a: Video[], target: Video[], op: Operation) {
  const keep = new Set(ids(target));
  const allowed = new Set(ids(candidates(a, op)));
  return a.every(
    (v) =>
      keep.has(v.key) ||
      (allowed.has(v.key) &&
        (op !== "duplicates" ||
          target.some((x) => x.id === v.id && !x.reason))),
  );
}
export async function apply(
  list: string,
  signal: AbortSignal,
  s: Settings,
  op: Operation,
  before: Video[],
  target: Video[],
  dom: boolean,
  range: string,
  tick: (stage: string, n?: number, total?: number) => void,
) {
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

  const validate = (fresh: Video[]) => {
    assertWritable(fresh);
    if (
      !same(ids(fresh), initial) ||
      fresh.some(
        (v, i) =>
          v.id !== before[i].id ||
          v.reason !== before[i].reason ||
          v.seconds !== before[i].seconds,
      )
    )
      throw Error("changed");
    if (removing && !canRemove(fresh, target, op)) throw Error("changed");
  };
  tick("checking");
  const live = dom
    ? await domRead(list, signal, s.delay)
    : await read(list, signal);
  validate(live);
  guard();
  if (same(goal, initial)) return live;
  if (!removing) {
    await backup(list, {
      at: Date.now(),
      operation: op,
      keys: initial,
      range,
    }).catch(() => {
      throw Error("storage");
    });
    guard();
  }
  if (dom) {
    if (removing) throw Error("offline");
    tick("drag", 0, goal.length);
    await drag(list, signal, live, goal, s.delay, (n, total) =>
      tick("drag", n, total),
    );
    // A matching screen is not proof of persistence.
    throw Error("verify");
  }
  let current = live;
  for (let pass = 0; pass < 3; pass++) {
    const actions: Action[] = removing
      ? current
          .filter((v) => !kept.has(v.key))
          .map((v) => ({ action: "ACTION_REMOVE_VIDEO", setVideoId: v.key }))
      : moves(ids(current), goal);
    for (let i = 0; i < actions.length; i += s.batch) {
      guard();
      const batch = actions.slice(i, i + s.batch);
      if (removing && i > 0) {
        const fresh = await read(list, signal, true);
        const done = new Set(actions.slice(0, i).map((x) => x.setVideoId));
        const expected = current.filter((v) => !done.has(v.key));
        if (
          !same(ids(fresh), ids(expected)) ||
          fresh.some(
            (v, j) =>
              v.id !== expected[j].id || v.reason !== expected[j].reason,
          ) ||
          !canRemove(fresh, target, op)
        )
          throw Error("changed");
      }
      guard();
      const stage = removing ? "removing" : pass ? "retry" : "sorting";
      tick(stage, i, actions.length);

      try {
        await send(list, signal, batch);
      } catch (e) {
        check(list, signal);
        if (
          e instanceof Error &&
          ["limit", "login", "rejected"].includes(e.message)
        )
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
