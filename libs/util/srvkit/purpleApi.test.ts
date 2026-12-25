import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { createHmac } from "node:crypto";
import { PurpleApi } from "./purpleApi";

interface Sent {
  url: string;
  authorization: string;
  body: { messages: unknown[]; scheduledDate?: string };
}

const options = { phone: "0212345678", apiKey: "standin-key", apiSecret: "standin-secret" };
const taken = { groupInfo: { count: { total: 1, registeredFailed: 0 } }, failedMessageList: [] };
const mute = new Response(null, { status: 299 });

describe("PurpleApi", () => {
  const sent: Sent[] = [];
  const limits: number[] = [];
  const spies: { mockRestore: () => void }[] = [];
  let answer: () => Response = () => Response.json(taken);
  let isCutting = false;
  let provider: ReturnType<typeof Bun.serve>;
  let cutter: Bun.TCPSocketListener<undefined>;

  beforeAll(() => {
    provider = Bun.serve({
      port: 0,
      idleTimeout: 0,
      fetch: async (req) => {
        sent.push({
          url: req.headers.get("x-standin-url") ?? "",
          authorization: req.headers.get("authorization") ?? "",
          body: (await req.json()) as Sent["body"],
        });
        const response = answer();
        return response === mute ? await new Promise<Response>(() => undefined) : response;
      },
    });
    cutter = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      socket: {
        data: (socket) => {
          sent.push({ url: "", authorization: "", body: { messages: [] } });
          socket.terminate();
        },
      },
    });
  });
  afterAll(async () => {
    await provider.stop(true);
    cutter.stop(true);
  });
  beforeEach(() => {
    sent.length = 0;
    limits.length = 0;
    isCutting = false;
    answer = () => Response.json(taken);
    const realFetch = globalThis.fetch;
    const realTimeout = AbortSignal.timeout.bind(AbortSignal);
    spies.push(
      spyOn(globalThis, "fetch").mockImplementation((async (url: string | URL, init?: RequestInit) => {
        const headers = new Headers(init?.headers);
        headers.set("x-standin-url", String(url));
        return await realFetch(`http://127.0.0.1:${isCutting ? cutter.port : provider.port}/`, { ...init, headers });
      }) as typeof fetch),
      spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
        limits.push(ms);
        return realTimeout(200);
      }),
    );
  });
  afterEach(() => {
    for (const spy of spies.splice(0)) spy.mockRestore();
  });

  const apiWithLog = () => {
    const api = Object.assign(new PurpleApi(), { options });
    const lines: string[] = [];
    for (const level of ["debug", "info", "warn", "error"] as const)
      spies.push(spyOn(api.logger, level).mockImplementation((line) => void lines.push(`${level} ${String(line)}`)));
    return { api, lines };
  };

  test("sends a code at once: only a caller who names a time books the text for it", async () => {
    const { api } = apiWithLog();
    expect(await api.sendPhoneCode("010-1234-5678", "929292", "hash")).toBe(true);
    const at = new Date("2027-01-01T00:00:00.000Z");
    expect(await api.send("01012345678", "새해 복 많이 받으세요", at)).toBe(true);

    expect(sent.map(({ url }) => url)).toEqual(Array(2).fill("https://api.solapi.com/messages/v4/send-many/detail"));
    const text = "[휴대폰 인증]: 인증번호 929292 를 입력하세요.\nhash";
    expect(sent[0]?.body).toEqual({ messages: [{ from: "0212345678", to: "01012345678", text }] });
    expect(sent[1]?.body.scheduledDate).toBe(at.toISOString());
  });

  test("signs each request with a salt of its own", async () => {
    const { api } = apiWithLog();
    await api.send("01012345678", "a");
    await api.send("01012345678", "a");
    const signed = /^HMAC-SHA256 apiKey=standin-key, date=(\S+), salt=(\w{12,64}), signature=(\w+)$/;
    const parts = sent.map(({ authorization }) => signed.exec(authorization) ?? []);
    for (const [, date = "", salt = "", signature] of parts) {
      expect(Math.abs(Date.parse(date) - Date.now())).toBeLessThan(5_000);
      expect(signature).toBe(createHmac("sha256", options.apiSecret).update(`${date}${salt}`).digest("hex"));
    }
    expect(parts[0]?.[2]).not.toBe(parts[1]?.[2]);
  });

  test("says that nobody knows once the provider stays silent or hangs up, and sends nothing a second time", async () => {
    const cases: [string, () => void][] = [
      ["silent", () => (answer = () => mute)],
      ["cut", () => (isCutting = true)],
      ["gateway", () => (answer = () => new Response("<html>bad gateway</html>", { status: 502 }))],
      ["no JSON", () => (answer = () => new Response("<html>login</html>"))],
    ];
    for (const [name, arrange] of cases) {
      const { api, lines } = apiWithLog();
      sent.length = 0;
      arrange();
      const failure = await api.sendPhoneCode("010-1234-5678", "929292", "hash").catch((error: Error) => error);
      expect({ name, failure: String((failure as Error).message) }).toEqual({
        name,
        failure: "util.error.textUnanswered",
      });
      await Bun.sleep(30);
      expect({ name, requestNum: sent.length }).toEqual({ name, requestNum: 1 });
      expect(lines).toHaveLength(1);
      expect(lines[0]).toStartWith("error send to ***5678: ");
      expect(lines[0]).not.toMatch(/929292|1234-/);
      isCutting = false;
      answer = () => Response.json(taken);
    }
    expect(new Set(limits)).toEqual(new Set([20_000]));
  });

  test("tells a text the provider refused from one that may have gone, with the provider's words in the log alone", async () => {
    const refusals = [
      () => new Response("<html>forbidden</html>", { status: 403 }),
      () => Response.json({ errorCode: "NotEnoughBalance", errorMessage: "잔액이 부족합니다." }, { status: 400 }),
      () =>
        Response.json({
          groupInfo: { count: { total: 1, registeredFailed: 1 } },
          failedMessageList: [
            { to: "01012345678", statusCode: "3040", statusMessage: "등록되지 않은 발신번호입니다." },
          ],
        }),
    ];
    const reasons = ["403", "400 NotEnoughBalance 잔액이 부족합니다.", "3040 등록되지 않은 발신번호입니다."];
    for (const [idx, refusal] of refusals.entries()) {
      const { api, lines } = apiWithLog();
      answer = refusal;
      const failure = (await api.send("010-1234-5678", "929292").catch((error: Error) => error)) as Error & {
        data?: unknown;
      };
      expect(failure.message).toBe("util.error.textNotSent");
      expect(failure.data).toBeUndefined();
      expect(lines).toEqual([`error send to ***5678: the provider refused it: ${reasons[idx]}`]);
    }
  });

  test("a provider that cannot be reached took nothing", async () => {
    const { api } = apiWithLog();
    spies.push(
      spyOn(globalThis, "fetch").mockImplementation((async () => {
        throw Object.assign(new TypeError("Unable to connect"), { code: "ECONNREFUSED" });
      }) as unknown as typeof fetch),
    );
    await expect(api.send("01012345678", "x")).rejects.toThrow("util.error.textNotSent");
  });
});
