import { afterEach, beforeEach, describe, expect, jest, spyOn, test } from "bun:test";
import { Logger } from "akanjs/common";
import { WsHeartbeat } from "./wsHeartbeat";

const second = 1_000;

/** The question by a socket, which opens a connection of its own. */
class StandInSocket {
  static readonly OPEN = 1;
  static isOpened = false;
  static asked: string[] = [];
  onopen?: () => void;
  onclose?: () => void;
  constructor(url: string) {
    StandInSocket.asked.push(url);
    setTimeout(() => (StandInSocket.isOpened ? this.onopen?.() : this.onclose?.()), 1);
  }
  close() {
    this.onopen = undefined;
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
    Object.assign(StandInSocket, { isOpened: false, asked: [] });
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

  test("is replaced after 135 seconds where no question over HTTP comes through", async () => {
    isReached = false;
    await pass(200);
    expect(gaveUpAt).toBeGreaterThan(135);
    expect(gaveUpAt).toBeLessThanOrEqual(160);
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
});
