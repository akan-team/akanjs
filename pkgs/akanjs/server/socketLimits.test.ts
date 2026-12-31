import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { BackendEnv } from "akanjs/base";
import { setTestEnv } from "../store/store.fixture";
import { TestFolders } from "../test/testFolders";
import { TestPort } from "../test/testPort";
import { until } from "../test/until";

setTestEnv("sessionRooms");
const { LiveRoomLimit } = await import("akanjs/service");
const { WsClient } = await import("../fetch/client/wsClient");
const { EndpointRateLimit } = await import("../signal/endpointRateLimit");
const { RoomKey } = await import("../signal/roomKey");
const { AkanServer } = await import("./akanServer");
const { RoomAdmission } = await import("./resolver/roomAdmission");
const { createNewsLib } = await import("./sessionRooms.fixture");

interface Answer {
  type?: string;
  code?: string;
  data?: { per?: string };
}
interface Page {
  ws: WebSocket;
  /** How many rooms' places each room it is in takes. */
  rooms: Map<string, number>;
}

const lengthOfPlace = 65_536;
let serial = 0;
const tokenOf = (seconds?: number) => {
  const claims = { self: { id: "u1" }, jti: serial++, ...(seconds ? { exp: Date.now() / 1000 + seconds } : {}) };
  return `header.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.signature`;
};
const randomOf = (seed: number) => {
  let state = seed;
  return (below: number) => {
    state = (Math.imul(state, 1_103_515_245) + 12_345) & 0x7fffffff;
    return Math.floor((state / 0x80000000) * below);
  };
};

describe("what one socket and one caller may take", () => {
  let dir: string;
  let server: InstanceType<typeof AkanServer>;
  const url = () => `ws://localhost:${process.env.PORT}/api/ws`;

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "akan-socket-limits-"));
    process.env.PORT = String(TestPort.next());
    const env = {
      workspaceRoot: dir,
      solid: { filePath: path.join(dir, "solid.db") },
      database: { sqlite: { filePath: path.join(dir, "data.db"), journalMode: "WAL", busyTimeoutMs: 5000 } },
    } as unknown as BackendEnv;
    server = new AkanServer("socketLimits", env, "all", createNewsLib());
    await server.start({ listen: true, web: false });
  });
  afterAll(async () => {
    await server.stop();
    await TestFolders.remove(dir);
  });

  test("a page keeps its socket while its app renews the token at each refusal of 35 rooms", async () => {
    const page = new WsClient(url());
    page.logger.warn = (() => undefined) as typeof page.logger.warn;
    const closed: number[] = [];
    let refused = 0;
    let isJoined = false;
    page.on<{ code: number }>("disconnect", ({ code }) => closed.push(code));
    page.configure({
      onError: () => {
        refused += 1;
        page.setJwt(tokenOf());
      },
    });
    try {
      page.setJwt(tokenOf());
      page.subscribe({
        key: "newsOf",
        data: ["public"],
        handleEvent: () => undefined,
        reads: { cursors: () => undefined, subscribed: () => void (isJoined = true) },
      });
      for (let n = 0; n < 35; n++) page.subscribe({ key: "newsOf", data: [`own ${n}`], handleEvent: () => undefined });
      page.connect();
      await until(() => isJoined && refused >= 70);
      await Bun.sleep(300);
      expect(closed).toEqual([]);
    } finally {
      page.destroy();
    }
  });

  describe("what a room keeps of its frames", () => {
    let page: WebSocket;
    const answers: { roomId?: string; requestRoomId?: string; subscribe?: boolean }[] = [];
    const ask = async (frame: object) => {
      const { length } = answers;
      page.send(JSON.stringify(frame));
      await until(() => answers.length > length);
      return answers.at(-1);
    };
    beforeEach(async () => {
      page = new WebSocket(url());
      page.onmessage = ({ data }) => void answers.push(JSON.parse(data as string));
      await new Promise((resolve) => page.addEventListener("open", resolve));
      await ask({ key: "__auth", data: [tokenOf(3_600)] });
    });
    afterEach(() => page.close());

    test("the arguments it declares, answered by the label its client asked with", async () => {
      const admitted = spyOn(RoomAdmission, "admit");
      const data = ["public", "one more"];
      try {
        const labels = { roomId: "newsOf-public", requestRoomId: "newsOf-public-one more" };
        expect(await ask({ key: "newsOf", data, subscribe: true })).toMatchObject({ ...labels, subscribe: true });
        expect(admitted.mock.calls[0]?.[3].getWebSocketContext().data).toEqual(["public"]);
        expect(await ask({ key: "newsOf", data, subscribe: false })).toMatchObject({ ...labels, subscribe: false });
      } finally {
        admitted.mockRestore();
      }
    });

    test("nothing to build again for each room at an unsubscribe", async () => {
      for (let n = 0; n < 12; n++) await ask({ key: "newsOf", data: [`topic ${n}`], subscribe: true });
      const built = spyOn(RoomKey, "idOf");
      try {
        const left = await ask({ key: "newsOf", data: ["topic 7"], subscribe: false });
        expect(left).toMatchObject({ roomId: "newsOf-topic%207", subscribe: false });
        expect(built.mock.calls.length).toBeLessThanOrEqual(2);
      } finally {
        built.mockRestore();
      }
    });
  });

  test("the places of a caller come back exactly, however its rooms are joined, joined again and left", async () => {
    const [perSocket, perCaller] = [12, 24];
    LiveRoomLimit.configure({ roomsPerSocket: perSocket, roomsPerCaller: perCaller });
    EndpointRateLimit.configure({ subscribe: false });
    const random = randomOf(7);
    const open = async (): Promise<Page> => {
      const page: Page = { ws: new WebSocket(url()), rooms: new Map() };
      await new Promise((resolve) => page.ws.addEventListener("open", resolve));
      await ask(page, JSON.stringify({ key: "__auth", data: [tokenOf(3_600)] }));
      return page;
    };
    const ask = async ({ ws }: Page, frame: string) => {
      const answer = Promise.withResolvers<Answer>();
      ws.onmessage = ({ data }) => answer.resolve(JSON.parse(data as string) as Answer);
      ws.send(frame);
      return await answer.promise;
    };
    //? An argument the room does not declare makes the frame longer and leaves the room the same.
    const frameOf = (topic: string, places: number, rejoin: boolean) => {
      const bare = JSON.stringify({ key: "newsOf", data: [topic, ""], subscribe: true, token: 1, rejoin });
      const length = places === 1 ? 0 : (places - 1) * lengthOfPlace + 1 + random(60_000) - bare.length;
      return bare.replace('""', `"${"x".repeat(length)}"`);
    };
    const takenBy = (page: Page) => [...page.rooms.values()].reduce((sum, places) => sum + places, 0);
    const pages = [await open(), await open(), await open()];
    const join = async (page: Page, topic: string, places: number, rejoin: boolean) => {
      const own = page.rooms.get(topic);
      const taken = pages.reduce((sum, one) => sum + takenBy(one), 0) - (own ?? 0);
      const isFullSocket = takenBy(page) - (own ?? 0) >= perSocket;
      const refusal = isFullSocket ? "socket" : taken >= perCaller * (rejoin ? 2 : 1) ? "caller" : undefined;
      const isAsked = own === undefined || places > own;
      const answer = await ask(page, frameOf(topic, places, rejoin));
      expect(answer.data?.per).toBe(isAsked ? refusal : undefined);
      if (isAsked && !refusal) page.rooms.set(topic, places);
    };
    try {
      for (let step = 0; step < 1_500; step++) {
        const at = random(pages.length);
        const page = pages[at] as Page;
        const topic = `topic ${random(9)}`;
        const turn = random(100);
        if (turn < 65) await join(page, topic, random(3) ? 1 : 1 + random(5), random(4) === 0);
        else if (turn < 97) {
          await ask(page, JSON.stringify({ key: "newsOf", data: [topic], subscribe: false }));
          page.rooms.delete(topic);
        } else {
          page.ws.close();
          await Bun.sleep(20);
          pages[at] = await open();
        }
      }
      for (const { ws } of pages.splice(0)) ws.close();
      await Bun.sleep(50);
      pages.push(await open(), await open());
      for (const page of pages) for (let n = 0; n < perSocket; n++) await join(page, `new ${n}`, 1, false);
      expect(pages.map(({ rooms }) => rooms.size)).toEqual([perSocket, perSocket]);
    } finally {
      for (const { ws } of pages) ws.close();
      LiveRoomLimit.reset();
      EndpointRateLimit.reset();
    }
  }, 30_000);
});
