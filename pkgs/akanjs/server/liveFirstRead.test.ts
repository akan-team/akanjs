import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { BackendEnv } from "akanjs/base";
import type { ClientSignal } from "akanjs/fetch";
import type { DatabaseService } from "akanjs/service";
import { liveReadHeader } from "../common/websocketContract";
import { setTestEnv } from "../store/store.fixture";
import { TestFolders } from "../test/testFolders";
import { TestPort } from "../test/testPort";
import { until } from "../test/until";

setTestEnv("crossTest");
const { FetchClient } = await import("akanjs/fetch");
const { store, StoreInstance, StoreRegistry } = await import("akanjs/store");
const { AkanServer } = await import("./akanServer");
const { crossItemConstant, crossItemSignal, createCrossLib } = await import("./multiInstance.fixture");

interface CrossItem {
  id: string;
  title: string;
  category: string;
}
type CrossItemService = DatabaseService & {
  createCrossItem: (data: Omit<CrossItem, "id">) => Promise<CrossItem>;
  updateCrossItem: (id: string, data: Omit<CrossItem, "id">) => Promise<CrossItem>;
  removeCrossItem: (id: string) => Promise<CrossItem>;
  __list: (...args: unknown[]) => Promise<unknown[]>;
};
type Do = Record<string, (...args: unknown[]) => Promise<void>>;

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "akan-live-first-read-"));
});
afterAll(() => TestFolders.remove(dir));

let port = 0;
let boots = 0;
let server: InstanceType<typeof AkanServer>;
let service: CrossItemService;
let lists: number;

const boot = async () => {
  process.env.PORT = String(port);
  const file = (name: string) => path.join(dir, `${port}.${name}.db`);
  const env = {
    workspaceRoot: dir,
    solid: { filePath: file("solid") },
    database: { sqlite: { filePath: file("data"), journalMode: "WAL", busyTimeoutMs: 5000 } },
  } as unknown as BackendEnv;
  server = new AkanServer(`crossTest${boots++}`, env, "all", createCrossLib());
  await server.start({ listen: true, web: false });
  service = server.getService("crossItem") as unknown as CrossItemService;
  const list = service.__list.bind(service);
  service.__list = async (...args) => {
    lists += 1;
    return await list(...args);
  };
};

const openPage = () => {
  const { sig, fetch } = FetchClient.build(
    { crossItem: crossItemConstant },
    { crossItem: crossItemSignal.serializedSignal },
    { origin: `http://localhost:${port}/api` },
  ) as unknown as {
    sig: { crossItem: ClientSignal<"crossItem"> };
    fetch: { instance: InstanceType<typeof FetchClient> };
  };
  class CrossItemStore extends store(sig.crossItem, () => ({})) {}
  StoreRegistry.register(CrossItemStore as never);
  const st = new StoreInstance(StoreRegistry.merge(`crossRoot${boots}`, CrossItemStore as never));
  return {
    do: st.do as unknown as Do,
    connect: () => fetch.instance.connect(),
    isLive: () => !fetch.instance.ws.awaitsRooms,
    close: () => fetch.instance.disconnect(),
    shown: () => {
      const state = st.get() as Record<string, unknown>;
      return {
        titles: [...(state.crossItemListInCategory as Iterable<CrossItem>)].map(({ title }) => title).sort(),
        count: (state.crossItemInsightInCategory as { count: number }).count,
      };
    },
  };
};

const settled = async (done: () => boolean) => await until(done, 10_000, 10);

describe("a write between a live list's first read and its subscription", () => {
  let page: ReturnType<typeof openPage>;
  let kept: CrossItem;

  beforeEach(async () => {
    port = TestPort.next();
    await boot();
    kept = await service.createCrossItem({ title: "kept", category: "a" });
    lists = 0;
    page = openPage();
    await page.do.initCrossItemInCategory("a");
    expect(page.shown()).toEqual({ titles: ["kept"], count: 1 });
    await page.do.watchLiveCrossItemInCategory(["a"]);
  });
  afterEach(async () => {
    page.close();
    await server.stop();
  });

  test("an insert is on screen once the room is live", async () => {
    await service.createCrossItem({ title: "added", category: "a" });
    page.connect();
    await settled(() => page.shown().count === 2);
    expect(page.shown()).toEqual({ titles: ["added", "kept"], count: 2 });
  });

  test("an insert is counted once the room is live, though another limit brought its row before", async () => {
    await service.createCrossItem({ title: "added", category: "a" });
    await page.do.setLimitOfCrossItemInCategory(10);
    expect(page.shown().titles).toEqual(["added", "kept"]);
    page.connect();
    await settled(() => page.shown().count === 2);
  });

  test("an update is on screen once the room is live", async () => {
    await service.updateCrossItem(kept.id, { title: "renamed", category: "a" });
    page.connect();
    await settled(() => page.shown().titles[0] === "renamed");
    expect(page.shown()).toEqual({ titles: ["renamed"], count: 1 });
  });

  test.each(["an edit", "a removal"])("a row that left by %s is gone once the room is live", async (by) => {
    if (by === "an edit") await service.updateCrossItem(kept.id, { title: "kept", category: "b" });
    else await service.removeCrossItem(kept.id);
    page.connect();
    await settled(() => page.shown().count === 0);
    expect(page.shown()).toEqual({ titles: [], count: 0 });
  });

  test("a restart in the gap costs one refetch, and the write before it is on screen", async () => {
    await service.createCrossItem({ title: "added", category: "a" });
    await server.stop();
    await boot();
    lists = 0;
    page.connect();
    await settled(() => page.shown().count === 2);
    await Bun.sleep(50);
    expect(page.shown()).toEqual({ titles: ["added", "kept"], count: 2 });
    expect(lists).toBe(1);
  });

  test("a refetch that joins a room already live is not asked for again", async () => {
    await service.createCrossItem({ title: "added", category: "a" });
    page.connect();
    await settled(() => page.shown().count === 2);
    await Bun.sleep(50);
    expect(lists).toBe(2);
    await page.do.watchLiveCrossItemInCategory(["a"]);
    await page.do.refreshCrossItemInCategory({ invalidate: true });
    await Bun.sleep(50);
    expect(lists).toBe(3);
  });

  test("a client that sends no cursor is acked as before, and hears what is written from then on", async () => {
    const frames: Record<string, unknown>[] = [];
    const socket = new WebSocket(`ws://localhost:${port}/api/ws`);
    socket.addEventListener("message", (event) => frames.push(JSON.parse(String(event.data))));
    await new Promise((resolve) => socket.addEventListener("open", resolve));
    await service.createCrossItem({ title: "added", category: "a" });
    socket.send(JSON.stringify({ key: "crossItemLiveInCategory", data: ["a"], subscribe: true }));
    await settled(() => frames.length === 1);
    expect(frames).toEqual([
      {
        type: "sub",
        roomId: expect.stringMatching(/^crossItemLiveInCategory-a::/),
        requestRoomId: "crossItemLiveInCategory-a",
        subscribe: true,
        cursor: { epoch: expect.any(String), seq: 0 },
      },
    ]);
    const { headers } = await fetch(`http://localhost:${port}/api/crossItem/crossItemListInCategory/a`);
    const reads = [headers.get(liveReadHeader)];
    socket.send(JSON.stringify({ key: "crossItemLiveInCategory", data: ["a"], subscribe: true, reads, token: 7 }));
    await settled(() => frames.length === 2);
    expect(frames.pop()).toEqual({ ...frames[0], current: true, token: 7 });
    const { id } = await service.createCrossItem({ title: "later", category: "a" });
    await settled(() => frames.length === 2);
    expect(frames[1]).toMatchObject({ type: "pub", data: { op: "enter", id } });
    socket.close();
  });

  test("nothing written, or only what the list does not show, runs no second list query", async () => {
    await service.createCrossItem({ title: "elsewhere", category: "b" });
    page.connect();
    await settled(page.isLive);
    expect(lists).toBe(1);

    await service.createCrossItem({ title: "added", category: "a" });
    await settled(() => page.shown().count === 2);
    expect(page.shown()).toEqual({ titles: ["added", "kept"], count: 2 });
    expect(lists).toBe(1);
  });
});

test("a page of a server that stamps no read asks nothing, and is as current as it was before", async () => {
  port = TestPort.next();
  await boot();
  await service.createCrossItem({ title: "kept", category: "a" });
  lists = 0;
  const ask = globalThis.fetch;
  const unstamped = spyOn(globalThis, "fetch").mockImplementation((async (...args: Parameters<typeof ask>) => {
    const res = await ask(...args);
    expect(res.headers.has(liveReadHeader)).toBe(true);
    res.headers.delete(liveReadHeader);
    return res;
  }) as typeof ask);
  const page = openPage();
  try {
    await page.do.initCrossItemInCategory("a");
    await page.do.watchLiveCrossItemInCategory(["a"]);
    await service.createCrossItem({ title: "missed", category: "a" });
    page.connect();
    await settled(page.isLive);
    expect(page.shown()).toEqual({ titles: ["kept"], count: 1 });
    await service.createCrossItem({ title: "later", category: "a" });
    await settled(() => page.shown().count === 2);
    expect(page.shown()).toEqual({ titles: ["kept", "later"], count: 2 });
    expect(lists).toBe(1);
  } finally {
    unstamped.mockRestore();
    page.close();
    await server.stop();
  }
});
