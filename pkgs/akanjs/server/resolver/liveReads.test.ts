import { beforeEach, describe, expect, test } from "bun:test";
import { type DocumentStore, getDefaultLiveRegistry, type LiveRegistry } from "akanjs/service";
import { liveReadHeader } from "../../common/websocketContract";
import { LiveReadCursor } from "../../signal/liveReadCursor";
import type { SliceInfo } from "../../signal/sliceInfo";
import { LiveReads } from "./liveReads";

const query = { category: "news" };
const room = { refName: "article", roomId: "articleLiveInCategory-news::digest", query };
const store = { deserialize: (text: string) => JSON.parse(text) } as unknown as DocumentStore;
const sliceOf = (option: { live?: boolean; cache?: number }) =>
  ({
    liveOption: option.live === false ? undefined : {},
    signalOption: { cache: option.cache },
  }) as unknown as SliceInfo;
const cursorOf = (result: object) => LiveReadCursor.stamp(result, new Response()).headers.get(liveReadHeader);

describe("LiveReads", () => {
  let live: LiveRegistry;
  let service: object;
  const heard = (category: string, id: string) =>
    LiveReads.logOf(live).heard({ refName: "article", next: JSON.stringify({ id, category }) }, id);
  const readOf = async (option = {}, during?: () => void) => {
    const rows = await LiveReads.read(service, sliceOf(option), query, async () => {
      during?.();
      return [];
    });
    return cursorOf(rows);
  };

  beforeEach(() => {
    live = getDefaultLiveRegistry();
    service = {};
    LiveReads.track(live, "article", service, store);
    LiveReads.logOf(live).placed("article", "mark");
    live.syncHub.join({ ...room, fallback: null });
  });

  test("a write that lands while the query runs counts as missed, as its rows may not hold it", async () => {
    const quiet = await readOf();
    expect(LiveReads.areCurrent(live, room, [quiet])).toBe(true);
    const during = await readOf({}, () => heard("news", "a"));
    expect(LiveReads.areCurrent(live, room, [during])).toBe(false);
    expect(LiveReads.areCurrent(live, room, [await readOf({}, () => heard("sports", "b"))])).toBe(true);
  });

  test("only a live slice's read is stamped, and none whose endpoint answers from a cache", async () => {
    expect(await readOf()).toBeString();
    expect(await readOf({ live: false })).toBeNull();
    expect(await readOf({ cache: 1_000 })).toBeNull();
  });

  test("a frame that names anything but a few short cursors is answered as one that cannot be told", async () => {
    const cursor = (await readOf()) as string;
    for (const sent of [null, cursor, {}, [], [1], [cursor, null], Array(5).fill(cursor), ["x".repeat(129)]])
      expect(LiveReads.areCurrent(live, room, sent)).toBe(false);
    expect(LiveReads.areCurrent(live, room, Array(4).fill(cursor))).toBe(true);
  });
});
