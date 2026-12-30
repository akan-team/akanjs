import { describe, expect, test } from "bun:test";
import { LiveReads, type LiveRoomReads } from "../fetch/client/liveReads";
import { LiveRoomWatch } from "./liveRoomWatch";

const readAt = (cursor: string) => LiveReads.note([], cursor);

describe("the cursors a live room is asked with", () => {
  test("stay those of the rows on screen, though the room before them is answered only now", () => {
    const watch = new LiveRoomWatch();
    const asked: LiveRoomReads[] = [];
    const subscribe = (reads: LiveRoomReads) => {
      asked.push(reads);
      return () => undefined;
    };
    const load = (signature: string, rows: object[]) =>
      watch.loaded([rows], { covering: watch.covering, signature, seed: rows, isCounted: true, begunAt: 0 });

    load("bread", readAt("first"));
    watch.open("bread", subscribe);
    expect(asked[0].cursors()).toEqual(["first"]);
    load("milk", readAt("second"));
    asked[0].subscribed(false);
    watch.close();
    watch.open("milk", subscribe);
    expect(asked[1].cursors()).toEqual(["second"]);
    asked[1].subscribed(false);
    expect(asked[1].cursors()).toBeUndefined();
  });
});
