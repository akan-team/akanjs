import { afterEach, beforeEach, describe, expect, jest, spyOn, test } from "bun:test";
import type { SerializedSignal } from "akanjs/signal";
import { FetchClient } from "./fetchClient";
import { HttpClient } from "./httpClient";

const minute = 60_000;

class StandInRequest {
  static sent: StandInRequest[] = [];
  upload: { onprogress?: (event: { loaded: number; total: number }) => void } = {};
  onload?: () => void;
  onerror?: () => void;
  status = 0;
  response = new ArrayBuffer(0);
  aborted = false;
  readonly headers: Record<string, string> = {};
  method = "";
  url = "";
  #answerHeaders = "";
  open(method: string, url: string) {
    Object.assign(this, { method, url });
  }
  setRequestHeader(name: string, value: string) {
    this.headers[name] = value;
  }
  getAllResponseHeaders() {
    return this.#answerHeaders;
  }
  send() {
    StandInRequest.sent.push(this);
  }
  abort() {
    this.aborted = true;
  }
  move(loaded: number, total = 100) {
    this.upload.onprogress?.({ loaded, total });
  }
  answer(body: unknown, status = 200, headers = "content-type: application/json\r\n") {
    this.status = status;
    this.response = new TextEncoder().encode(JSON.stringify(body)).buffer as ArrayBuffer;
    this.#answerHeaders = headers;
    this.onload?.();
  }
}

describe("an upload on its way", () => {
  const scope = globalThis as { window?: EventTarget; XMLHttpRequest?: unknown };
  const before = { window: scope.window, XMLHttpRequest: scope.XMLHttpRequest };
  let network: ReturnType<typeof spyOn<typeof globalThis, "fetch">>;
  let isReached = true;

  beforeEach(() => {
    StandInRequest.sent = [];
    isReached = true;
    scope.window = Object.assign(new EventTarget(), { XMLHttpRequest: StandInRequest });
    scope.XMLHttpRequest = StandInRequest;
    network = spyOn(globalThis, "fetch").mockImplementation((async () => {
      if (isReached) return new Response();
      throw new TypeError("Failed to fetch");
    }) as unknown as typeof fetch);
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
    network.mockRestore();
    for (const [name, value] of Object.entries(before))
      if (value === undefined) delete scope[name as keyof typeof scope];
      else Object.assign(scope, { [name]: value });
  });

  const upload = async (options = {}) => {
    const body = new FormData();
    body.append("files", new File(["a"], "a.png"));
    const how: { is: unknown } = { is: "out" };
    const asked = new HttpClient("http://app.test/api").post("/file/addFiles", body, options);
    void asked.then(
      (value) => (how.is = value),
      (error: { error?: string }) => (how.is = error.error ?? error),
    );
    await jest.advanceTimersByTimeAsync(0);
    return { how, request: StandInRequest.sent.at(-1) as StandInRequest };
  };
  const pass = (ms: number) => jest.advanceTimersByTimeAsync(ms);

  test("ends as on a lost line once nothing of it has gone out for a minute", async () => {
    const { how, request } = await upload();
    request.move(40);
    await pass(minute - 5_000);
    expect(how.is).toBe("out");
    await pass(10_000);
    expect(how.is).toBe("base.error.serverUnreachable");
    expect(request.aborted).toBe(true);
  });

  test("goes on for as long as a slow line carries some of it", async () => {
    const { how, request } = await upload();
    for (let part = 1; part < 40; part += 1) {
      request.move(part, 40);
      await pass(50_000);
    }
    request.move(40, 40);
    request.answer(["file"]);
    await pass(0);
    expect(how.is).toEqual(["file"]);
  });

  test("waits while another upload of the page has the line", async () => {
    const waiting = await upload();
    const moving = await upload();
    for (let part = 1; part < 10; part += 1) {
      moving.request.move(part);
      await pass(50_000);
    }
    expect(waiting.how.is).toBe("out");
    await pass(minute);
    expect([waiting.how.is, moving.how.is]).toEqual(Array(2).fill("base.error.serverUnreachable"));
  });

  test("leaves a server that is reached ten minutes to put the files away, or what the endpoint declares", async () => {
    const plain = await upload();
    plain.request.move(100);
    await pass(9 * minute);
    expect(plain.how.is).toBe("out");
    await pass(2 * minute);
    expect(plain.how.is).toBe("base.error.serverUnreachable");

    const declared = await upload({ declaredTimeout: 30 * minute });
    declared.request.move(100);
    await pass(29 * minute);
    expect(declared.how.is).toBe("out");
  });

  test("ends after the last byte when the server answers nothing else either", async () => {
    const { how, request } = await upload();
    request.move(100);
    isReached = false;
    await pass(minute - 5_000);
    expect(how.is).toBe("out");
    await pass(10_000);
    expect(how.is).toBe("base.error.serverUnreachable");
  });

  test("waits another minute for its answer once the line that went away is back", async () => {
    const { how, request } = await upload();
    request.move(100);
    await pass(30_000);
    scope.window?.dispatchEvent(new Event("online"));
    await pass(50_000);
    expect(how.is).toBe("out");
    await pass(15_000);
    expect(how.is).toBe("base.error.serverUnreachable");
  });

  test("goes on behind a service worker, which tells nothing of its way, for as long as the server is reached", async () => {
    Object.defineProperty(navigator, "serviceWorker", { value: { controller: {} }, configurable: true });
    try {
      const passedOn = await upload();
      await pass(20 * minute);
      expect(passedOn.how.is).toBe("out");
      passedOn.request.answer(["file"]);
      await pass(0);
      expect(passedOn.how.is).toEqual(["file"]);

      const left = await upload();
      left.request.move(40);
      await pass(minute + 5_000);
      expect(left.how.is).toBe("base.error.serverUnreachable");

      const silent = await upload();
      isReached = false;
      await pass(minute + 5_000);
      expect(silent.how.is).toBe("base.error.serverUnreachable");
    } finally {
      Reflect.deleteProperty(navigator, "serviceWorker");
    }
  });

  test("of a form takes the time that its endpoint declares", async () => {
    const addFiles = {
      type: "mutation",
      args: [],
      returns: { refName: "Any" },
      fileUpload: true,
      timeout: 30 * minute,
    } satisfies SerializedSignal["endpoint"][string];
    const client = new FetchClient("http://app.test/api", {}, { file: { endpoint: { addFiles } } });
    const how: { is: unknown } = { is: "out" };
    void (client.handler.uploadFiles([new File(["a"], "a.png")], "note") as Promise<unknown>).catch(
      (error: { error?: string }) => (how.is = error.error ?? error),
    );
    await pass(0);
    StandInRequest.sent.at(-1)?.move(100);
    await pass(29 * minute);
    expect(how.is).toBe("out");
  });

  test("goes by `fetch` where its answer is read as it comes", async () => {
    const body = new FormData();
    body.append("files", new File(["a"], "a.png"));
    network.mockImplementation((async () => new Response("part")) as unknown as typeof fetch);
    const answer = await new HttpClient("http://app.test/api").open("/file/convert", { method: "POST", body });
    expect([await answer.text(), StandInRequest.sent.length]).toEqual(["part", 0]);
  });

  test("answers as any call does", async () => {
    const refused = await upload();
    expect(refused.request).toMatchObject({ method: "POST", url: "http://app.test/api/file/addFiles" });
    expect(refused.request.headers).toMatchObject({ accept: "application/json" });
    refused.request.answer({ error: "file.error.fileTooLarge", statusCode: 413 }, 413);
    await pass(0);
    expect(refused.how.is).toBe("file.error.fileTooLarge");

    const cut = await upload();
    cut.request.onerror?.();
    await pass(0);
    expect(cut.how.is).toBe("base.error.serverUnreachable");

    const left = new AbortController();
    const ended = await upload({ signal: left.signal });
    left.abort(new DOMException("left", "AbortError"));
    await pass(0);
    expect(ended.how.is).toMatchObject({ name: "AbortError" });
    expect(ended.request.aborted).toBe(true);
  });
});
