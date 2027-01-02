import { afterEach, beforeEach, describe, expect, jest, spyOn, test } from "bun:test";
import { Logger } from "akanjs/common";
import { WsHeartbeat } from "./wsHeartbeat";

const second = 1_000;

/** The question by a socket, which opens a connection of its own. */
class StandInSocket {
  static readonly OPEN = 1;
  static isOpened = false;
  /** Whether the app behind it answers a question as well. */
  static isAnswered = false;
  static answersAfterMs = 1;
  static asked: string[] = [];
  onopen?: () => void;
  onclose?: () => void;
  onmessage?: () => void;
  constructor(url: string) {
    StandInSocket.asked.push(url);
    setTimeout(() => (StandInSocket.isOpened ? this.onopen?.() : this.onclose?.()), 1);
  }
  send() {
    if (StandInSocket.isAnswered) setTimeout(() => this.onmessage?.(), StandInSocket.answersAfterMs);
  }
  close() {
    this.onopen = undefined;
    this.onmessage = undefined;
  }
}

describe("a socket that says nothing", () => {
  const scope = globalThis as { window?: unknown; document?: unknown; WebSocket?: unknown };
  const before = { window: scope.window, document: scope.document, WebSocket: scope.WebSocket };
  const logger = new Logger("WsHeartbeatTest");
  let page: EventTarget & { visibilityState: string };
  let network: ReturnType<typeof spyOn<typeof globalThis, "fetch">>;
  let isReached = true;
  let pings: number[] = [];
  let gaveUpAt: number | null = null;
  let heartbeat: WsHeartbeat;
  let startedAt = 0;

  const now = () => (Date.now() - startedAt) / second;
  const pass = async (seconds: number) => {
    for (let gone = 0; gone < seconds; gone += 0.5) await jest.advanceTimersByTimeAsync(500);
  };
  const open = () => {
    const socket = {
      url: "wss://app.test/ws",
      readyState: WebSocket.OPEN,
      send: (frame: string) => void (frame.includes("__ping") && pings.push(now())),
    };
    heartbeat.start(socket as unknown as WebSocket);
    return socket as unknown as WebSocket;
  };

  beforeEach(() => {
    jest.useFakeTimers();
    startedAt = Date.now();
    page = Object.assign(new EventTarget(), { visibilityState: "visible" });
    Object.assign(scope, { window: new EventTarget(), document: page, WebSocket: StandInSocket });
    Object.assign(StandInSocket, { isOpened: false, isAnswered: false, answersAfterMs: 1, asked: [] });
    isReached = true;
    pings = [];
    gaveUpAt = null;
    logger.warn = (() => undefined) as typeof logger.warn;
    network = spyOn(globalThis, "fetch").mockImplementation((async () => {
      if (isReached) return new Response();
      throw new TypeError("Failed to fetch");
    }) as unknown as typeof fetch);
    heartbeat = new WsHeartbeat(logger, () => (gaveUpAt = now()));
    open();
  });
  afterEach(() => {
    heartbeat.stop();
    jest.useRealTimers();
    network.mockRestore();
    for (const [name, value] of Object.entries(before))
      if (value === undefined) delete scope[name as keyof typeof scope];
      else Object.assign(scope, { [name]: value });
  });

  test("is replaced 45 seconds after the question it leaves unanswered", async () => {
    await pass(23);
    heartbeat.heard();
    await pass(100);
    expect(gaveUpAt).toBe(45 + 45);
    expect(network).toHaveBeenCalledTimes(1);
    expect(String(network.mock.calls[0]?.[0])).toBe("https://app.test/_akan/app/health");
  });

  test("is replaced as soon where the browser asks by a connection as silent as the socket's", async () => {
    network.mockImplementation((async (_url: string, { signal }: RequestInit) => {
      await new Promise((_, reject) => signal?.addEventListener("abort", reject));
    }) as unknown as typeof fetch);
    StandInSocket.isOpened = true;
    await pass(75);
    expect(gaveUpAt).toBeCloseTo(45 + 22.5 + 2.5, 1);
    expect(StandInSocket.asked).toEqual(["wss://app.test/ws"]);
  });

  test("keeps its place while it answers, or while the server stands still for 40 seconds", async () => {
    for (let round = 0; round < 5; round += 1) {
      await pass(40);
      heartbeat.heard();
    }
    expect(gaveUpAt).toBeNull();
    expect(network).not.toHaveBeenCalled();
  });

  test("keeps its place on a line that carries nothing else either, and no longer once the line is back", async () => {
    isReached = false;
    await pass(100);
    expect(gaveUpAt).toBeNull();
    isReached = true;
    await pass(30);
    expect(gaveUpAt).toBe(22.5 + 45 * 2);
  });

  test("has the time of before after one that was replaced, as the same long frame may be on its way again", async () => {
    await pass(68);
    expect(gaveUpAt).toBe(22.5 + 45);
    gaveUpAt = null;
    open();
    await pass(1);
    heartbeat.heard();
    await pass(110);
    expect(gaveUpAt).toBeNull();

    heartbeat.heard();
    heartbeat.answered();
    await pass(70);
    expect(gaveUpAt).not.toBeNull();
  });

  test("has the time of before while a long message of the page goes out ahead of the question", async () => {
    const socket = open();
    heartbeat.send(socket, "x".repeat(4_000_000));
    await pass(110);
    expect(gaveUpAt).toBeNull();

    heartbeat.heard();
    heartbeat.answered();
    heartbeat.send(socket, "x".repeat(1_000));
    await pass(70);
    expect(gaveUpAt).not.toBeNull();
  });

  test("has that time also where the answer to a question from before the message comes meanwhile", async () => {
    const socket = open();
    await pass(23);
    heartbeat.send(socket, "x".repeat(4_000_000));
    await pass(1);
    heartbeat.heard();
    heartbeat.answered();
    await pass(110);
    expect(gaveUpAt).toBeNull();
  });

  test("is replaced after 135 seconds where no question over HTTP comes through", async () => {
    isReached = false;
    await pass(200);
    expect(gaveUpAt).toBeGreaterThan(135);
    expect(gaveUpAt).toBeLessThanOrEqual(160);
  });

  test("is replaced as soon where the clock was set back while the line was silent", async () => {
    isReached = false;
    await pass(75);
    jest.setSystemTime(new Date(Date.now() - 3_600 * second));
    await pass(60);
    isReached = true;
    await pass(30);
    expect(gaveUpAt).toBe(22.5 + 45 * 3 - 3_600);
  });

  test("is asked half as often while the page is hidden", async () => {
    const answered = async (seconds: number) => {
      pings = [];
      for (let gone = 0; gone < seconds; gone += 1) {
        await pass(1);
        heartbeat.heard();
      }
      return pings.length;
    };
    expect(await answered(180)).toBe(8);
    page.visibilityState = "hidden";
    expect(await answered(180)).toBe(4);
  });

  test("is asked anew by a page that slept over the answer", async () => {
    await pass(30);
    jest.setSystemTime(new Date(Date.now() + 60 * second));
    await pass(38);
    expect(network).not.toHaveBeenCalled();
    expect(gaveUpAt).toBeNull();
    heartbeat.heard();
    await pass(10);
    expect(gaveUpAt).toBeNull();
  });

  describe("under numbers of the app's own", () => {
    const quick = { everyMs: 10 * second, silenceMs: 15 * second };
    /** How long the older socket's answer may come after the other's. */
    const apart = 1;
    const show = (visibilityState: string) => {
      page.visibilityState = visibilityState;
      page.dispatchEvent(new Event("visibilitychange"));
    };
    /** A sound line: each question is answered `afterSeconds` later. */
    const answerAll = (socket: WebSocket, afterSeconds: number) =>
      Object.assign(socket, {
        send: () => {
          pings.push(now());
          setTimeout(() => {
            heartbeat.heard();
            heartbeat.answered();
          }, afterSeconds * second);
        },
      });

    beforeEach(() => {
      Object.assign(StandInSocket, { isOpened: true, isAnswered: true });
      heartbeat.configure(quick);
    });

    test("is replaced so long after the question it leaves unanswered", async () => {
      await pass(7);
      heartbeat.heard();
      await pass(30);
      expect(pings.slice(0, 2)).toEqual([10, 20]);
      expect(gaveUpAt).toBeCloseTo(10 + 15 + apart, 1);
      expect(StandInSocket.asked).toEqual(["wss://app.test/ws"]);
      expect(network).not.toHaveBeenCalled();
    });

    test("holds on an open socket from then on, and the numbers of before once it is taken back", async () => {
      heartbeat.configure(undefined);
      await pass(50);
      expect(pings).toEqual([22.5, 45]);
      pings = [];
      heartbeat.configure(quick);
      await pass(15);
      expect(gaveUpAt).toBeNull();
      expect(pings).toEqual([50, 60]);
      await pass(2);
      expect(gaveUpAt).toBeCloseTo(50 + 15 + apart, 1);

      open();
      heartbeat.configure(undefined);
      heartbeat.answered();
      const givenUpAt = now() + 22.5 + 45;
      await pass(80);
      expect(gaveUpAt ?? 0).toBe(givenUpAt);
    });

    test("changes nothing for a hidden page", async () => {
      show("hidden");
      answerAll(open(), 1);
      await pass(180);
      expect(pings).toHaveLength(4);
      open();
      await pass(80);
      expect(gaveUpAt).toBe(180 + 22.5 + 45);
    });

    test("changes nothing for a client without a page", async () => {
      heartbeat.stop();
      delete scope.document;
      const bare = new WsHeartbeat(logger, () => (gaveUpAt = now()));
      bare.configure(quick);
      const socket = { url: "wss://app.test/ws", readyState: WebSocket.OPEN, send: () => void pings.push(now()) };
      pings = [];
      bare.start(socket as unknown as WebSocket);
      await pass(80);
      expect(pings).toEqual([22.5]);
      expect(gaveUpAt).toBe(22.5 + 45);
      bare.stop();
    });

    test("keeps a sound socket as its page comes back after a minute in the background, or asleep", async () => {
      for (const [isHidden, leftAfter] of [
        [true, 25],
        [false, 25],
        [true, 22],
        [false, 22],
      ] as const) {
        answerAll(open(), 4);
        await pass(leftAfter);
        if (isHidden) show("hidden");
        jest.setSystemTime(new Date(Date.now() + 60 * second));
        await jest.advanceTimersByTimeAsync(1);
        show("visible");
        await pass(45);
        expect(gaveUpAt).toBeNull();
      }
      expect(StandInSocket.asked).toEqual([]);
    });

    test("counts from the first question of a page that is seen again", async () => {
      show("hidden");
      await pass(23);
      expect(pings).toEqual([22.5]);
      await pass(7);
      heartbeat.heard();
      await pass(2);
      show("visible");
      await pass(25);
      expect(gaveUpAt).toBeNull();
      await pass(2);
      expect(gaveUpAt).toBeCloseTo(32 + 10 + 15 + apart, 1);
    });

    test("keeps its place where the app goes on after it stood still, and the other socket's answer is here first", async () => {
      StandInSocket.answersAfterMs = 2 * second;
      await pass(27);
      await jest.advanceTimersByTimeAsync(40);
      heartbeat.heard();
      heartbeat.answered();
      await pass(10);
      expect(StandInSocket.asked).toHaveLength(1);
      expect(gaveUpAt).toBeNull();
    });

    test("keeps its place where a gateway answers for an app that stands still", async () => {
      StandInSocket.isAnswered = false;
      await pass(50);
      expect(gaveUpAt).toBeNull();
      expect(StandInSocket.asked.length).toBeGreaterThanOrEqual(2);
      await pass(6);
      expect(gaveUpAt).toBe(10 + 45);
    });

    test("is replaced as soon where the clock was set back while the line was silent", async () => {
      isReached = StandInSocket.isOpened = false;
      await pass(30);
      jest.setSystemTime(new Date(Date.now() - 3_600 * second));
      await pass(15);
      isReached = StandInSocket.isOpened = true;
      await pass(45);
      expect(gaveUpAt).not.toBeNull();
    });

    test.each([
      [5, 11],
      [5, 22],
      [10, 11],
      [10, 22],
      [20, 40],
    ])(
      "is replaced within 45 seconds where HTTP alone answers, asked every %d, by another after %d",
      async (every, silence) => {
        StandInSocket.isAnswered = false;
        heartbeat.configure({ everyMs: every * second, silenceMs: silence * second });
        open();
        await pass(100);
        expect(gaveUpAt).toBeCloseTo(every + 45, 1);
      },
    );

    test("asks a server that is not there no more often than before", async () => {
      isReached = StandInSocket.isOpened = false;
      await pass(130);
      expect(gaveUpAt).toBeNull();
      expect(StandInSocket.asked.length).toBeLessThanOrEqual(4);
    });

    test("keeps its time where the same numbers are set again and again", async () => {
      for (let idx = 0; idx < 8; idx++) {
        heartbeat.configure({ ...quick });
        await pass(4);
      }
      expect(gaveUpAt).toBeCloseTo(10 + 15 + apart, 1);
    });

    test("waits longer after each socket that went silent soon, and no longer once one has stood for two minutes", async () => {
      const silentFor = async () => {
        gaveUpAt = null;
        open();
        const askedAt = now() + 10;
        await pass(10.5);
        heartbeat.heard();
        heartbeat.answered();
        await pass(80);
        return Math.round((gaveUpAt ?? Number.NaN) - askedAt - 10);
      };
      expect([await silentFor(), await silentFor(), await silentFor(), await silentFor()]).toEqual([
        15 + apart,
        30 + apart,
        45,
        45,
      ]);
      answerAll(open(), 1);
      await pass(132);
      expect(await silentFor()).toBe(15 + apart);
    });

    test("keeps its place while a long message of the page goes out on a slow line", async () => {
      heartbeat.send(open(), "x".repeat(100 * 1024));
      await pass(40);
      expect(gaveUpAt).toBeNull();
      await pass(2);
      expect(gaveUpAt).toBeCloseTo(10 + 15 * 2 + apart, 1);
    });

    test.each([
      [{ everyMs: 1, silenceMs: 0 }, 5, 5],
      [{ everyMs: 12 * second, silenceMs: second }, 12, 12],
      [{ everyMs: Number.NaN, silenceMs: Number.POSITIVE_INFINITY }, 22.5, 45],
      [{ everyMs: 10 * second, silenceMs: Number.NaN }, 22.5, 45],
      [{ everyMs: 10 * second, silenceMs: Number.POSITIVE_INFINITY }, 10, 45],
      [{ everyMs: 60 * second, silenceMs: 90 * second }, 22.5, 45],
    ])("%j asks every %d seconds and waits for %d", async (numbers, every, silence) => {
      heartbeat.configure(numbers);
      open();
      await pass(80);
      expect(pings[0]).toBe(every);
      expect(gaveUpAt).toBeCloseTo(every + silence + (silence < 45 ? apart : 0), 1);
    });
  });
});
