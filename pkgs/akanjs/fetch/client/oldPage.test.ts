import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import { getEnv, resetEnvCache } from "../../base/baseEnv";
import type { SerializedEndpoint } from "../../signal/types";
import { showActionErrorMessage } from "../../store/actionErrorMessage";
import { MemoryStorage } from "../../store/store.fixture";
import { FetchClient } from "./fetchClient";
import { argOf, SentRequests } from "./sentRequests.fixture";

const builtAt = Date.parse("2026-12-24T09:00:00Z");
const before = builtAt - 60_000;
const elsewhere = "https://hub.example/api";
const notice = "base.newVersion true";

const text = { refName: "String" };
const endpoint: { [key: string]: SerializedEndpoint } = {
  startRepair: { type: "mutation", args: [argOf("param", "id", "ID")], returns: text },
  orders: { type: "query", args: [], returns: text },
  desk: { type: "pubsub", args: [argOf("room", "no")], returns: text },
};
const gone = { error: "Not Found", statusCode: 404, code: "routeNotFound", builtAt };
const lacking = { error: "base.error.requiredArgument", statusCode: 400, data: { name: "reason" }, builtAt };

class Socket {
  static readonly OPEN = 1;
  static readonly CLOSED = 3;
  static opened: Socket[] = [];
  readyState = 0;
  sent: { key?: string; token?: number }[] = [];
  onopen?: (event: unknown) => void;
  onmessage?: (event: { data: string }) => void;
  constructor(readonly url: string) {
    Socket.opened.push(this);
  }
  open() {
    this.readyState = Socket.OPEN;
    this.onopen?.({});
  }
  refuse() {
    const { key, token } = this.sent.at(-1) ?? {};
    this.onmessage?.({ data: JSON.stringify({ ...gone, key, token }) });
  }
  send(frame: string) {
    this.sent.push(JSON.parse(frame) as { key?: string; token?: number });
  }
  close() {
    this.readyState = Socket.CLOSED;
  }
}

const publicEnv = {
  AKAN_PUBLIC_APP_NAME: "shop",
  AKAN_PUBLIC_REPO_NAME: "akanjs",
  AKAN_PUBLIC_SERVE_DOMAIN: "example.test",
  AKAN_PUBLIC_OPERATION_MODE: "cloud",
};
const given = { env: { ...process.env }, WebSocket: globalThis.WebSocket };

let asked: string[] = [];
let refresh = () => undefined as void;
let client: FetchClient;
const openPage = (pageBuiltAt: number | string | undefined, { asks = true } = {}) => {
  asked = [];
  const isOfCsr = typeof pageBuiltAt === "string";
  Object.assign(globalThis, {
    document: { querySelector: () => (isOfCsr ? { dataset: { akanBuiltAt: pageBuiltAt } } : null) },
    __AKAN_BUILT_AT__: isOfCsr ? undefined : pageBuiltAt,
    __AKAN_ASK_RELOAD__: (reload: () => void, isUnsure: boolean, words: string) => {
      refresh = reload;
      if (asks) asked.push(`${words} ${isUnsure}`);
      return asks;
    },
  });
};
const refusalOf = async (answer: { statusCode: number }, option?: { origin: string }) => {
  using _sent = new SentRequests(Response.json(answer, { status: answer.statusCode }));
  const startRepair = client.handler.startRepair as (...args: unknown[]) => Promise<unknown>;
  return await startRepair("1234567890abcdef12345678", option).catch((error: unknown) => error);
};
const wordsOf = (error: unknown) => {
  const words: string[] = [];
  showActionErrorMessage(error, (content) => words.push(content));
  return words;
};
/** What a press whose action meets `answer` shows: its own words, and what the page asks. */
const pressed = async (answer: { statusCode: number }, option?: { origin: string }) => {
  const error = await refusalOf(answer, option);
  asked = [];
  return [wordsOf(error), asked];
};

beforeAll(() => {
  Object.assign(process.env, publicEnv);
  resetEnvCache();
  globalThis.WebSocket = Socket as unknown as typeof WebSocket;
});
beforeEach(() => {
  Socket.opened = [];
  client = new FetchClient(getEnv().serverHttpUri, {}, { order: { endpoint } });
});
afterEach(() => {
  client.ws.destroy();
  for (const name of ["document", "__AKAN_BUILT_AT__", "__AKAN_ASK_RELOAD__"]) Reflect.deleteProperty(globalThis, name);
});
afterAll(() => {
  process.env = given.env;
  globalThis.WebSocket = given.WebSocket;
  resetEnvCache();
});

describe("a page whose server is of a later build", () => {
  //? First in its file: the page asks for its own calls once in its life.
  test("asks for the new version once by itself, for a room or a call that is gone", async () => {
    openPage(before);
    const subscribeDesk = client.handler.subscribeDesk as (...args: unknown[]) => () => void;
    client.connect();
    subscribeDesk("1", () => undefined, { origin: elsewhere });
    subscribeDesk("1", () => undefined);
    const other = Socket.opened.find(({ url }) => url.includes("hub.example"));
    const own = Socket.opened.find((socket) => socket !== other);
    other?.open();
    other?.refuse();
    expect([other?.sent.length, asked]).toEqual([1, []]);

    own?.open();
    own?.refuse();
    expect([own?.sent.length, asked]).toEqual([1, [notice]]);
    own?.refuse();
    await refusalOf(gone);
    expect(asked).toEqual([notice]);
  });

  test("asks at every press, in place of the words to try again", async () => {
    openPage(before);
    for (const answer of [gone, gone, lacking]) expect(await pressed(answer)).toEqual([[], [notice]]);
  });

  test("says what failed once a refresh brought the same page again, and asks anew some minutes later", async () => {
    Object.assign(globalThis, { sessionStorage: new MemoryStorage() });
    const now = spyOn(performance, "now").mockReturnValue(1_000);
    try {
      openPage(before);
      expect(await pressed(gone)).toEqual([[], [notice]]);
      const reload = mock();
      Object.assign(globalThis, { window: { location: { reload } } });
      refresh();
      Reflect.deleteProperty(globalThis, "window");
      expect(reload).toHaveBeenCalledTimes(1);
      openPage(before);
      expect(await pressed(gone)).toEqual([["base.error.requestFailed"], []]);
      now.mockReturnValue(10 * 60_000);
      expect(await pressed(gone)).toEqual([[], [notice]]);
      now.mockReturnValue(1_000);
      openPage(before + 1);
      expect(await pressed(gone)).toEqual([[], [notice]]);
    } finally {
      now.mockRestore();
      Reflect.deleteProperty(globalThis, "sessionStorage");
    }
  });

  test("reads its own build off the document of an app drawn in the browser too", async () => {
    openPage(String(before));
    expect(await pressed(gone)).toEqual([[], [notice]]);
  });

  test("asks as well where an upload is refused, which goes by a request of another kind", async () => {
    class Refused {
      upload = {};
      status = 404;
      response = new TextEncoder().encode(JSON.stringify(gone)).buffer;
      onload?: () => void;
      open = () => undefined;
      setRequestHeader = () => undefined;
      getAllResponseHeaders = () => "content-type: application/json\r\n";
      send = () => this.onload?.();
      abort = () => undefined;
    }
    Object.assign(globalThis, { window: new EventTarget(), XMLHttpRequest: Refused });
    Object.assign(globalThis.window, { XMLHttpRequest: Refused });
    try {
      openPage(before);
      const addFiles = { ...endpoint.startRepair, args: [], fileUpload: true };
      const shop = new FetchClient(getEnv().serverHttpUri, {}, { file: { endpoint: { addFiles } } });
      const sent = shop.handler.uploadFiles([new File(["a"], "bike.jpg")], "order") as Promise<unknown>;
      const error = await sent.catch((refusal: unknown) => refusal);
      asked = [];
      expect([wordsOf(error), asked]).toEqual([[], [notice]]);
    } finally {
      for (const name of ["window", "XMLHttpRequest"]) Reflect.deleteProperty(globalThis, name);
    }
  });

  test("says what failed where the root layout wants no notice, and for any other refusal", async () => {
    openPage(before, { asks: false });
    expect(await pressed(gone)).toEqual([["base.error.requestFailed"], []]);
    openPage(before);
    const { builtAt: _mark, ...unmarked } = lacking;
    expect(await pressed(unmarked)).toEqual([["base.error.requiredArgument"], []]);
  });
});

test("the words stay for a page of the same build, of a later one and of one that names none, as an installed app's", async () => {
  for (const pageBuiltAt of [builtAt, String(builtAt), builtAt + 1, undefined]) {
    openPage(pageBuiltAt);
    expect(await pressed(gone)).toEqual([["base.error.requestFailed"], []]);
  }
});

test("the words stay for a call to another server, whose builds are not the page's", async () => {
  openPage(before);
  expect(await pressed(gone, { origin: elsewhere })).toEqual([["base.error.requestFailed"], []]);
  const { origin } = new URL(getEnv().serverHttpUri);
  expect(await pressed(gone, { origin: `${origin}/apps/ticket/api` })).toEqual([["base.error.requestFailed"], []]);
  client = new FetchClient(elsewhere, {}, { order: { endpoint } });
  expect(await pressed(gone)).toEqual([["base.error.requestFailed"], []]);
});
