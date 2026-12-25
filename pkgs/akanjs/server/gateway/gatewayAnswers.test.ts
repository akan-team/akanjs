import { afterEach, describe, expect, test } from "bun:test";
import type { Logger } from "akanjs/common";
import { GatewayAnswers } from "./gatewayAnswers";

const { warnEveryMs } = GatewayAnswers;
afterEach(() => {
  GatewayAnswers.warnEveryMs = warnEveryMs;
});

const answersOf = () => {
  const lines: string[] = [];
  const answers = new GatewayAnswers({ warn: (line: string) => lines.push(line) } as unknown as Logger);
  return { answers, lines };
};

const asking = (accept: string) => new Request("http://localhost/orders", { headers: { accept } });
const supervisor = { crashLoopDetail: () => null };

describe("GatewayAnswers", () => {
  test("answers each caller in the form it reads, with a wait where there is one to name", async () => {
    const { answers } = answersOf();
    const page = await answers.busy(asking("text/html"), "limit");
    const api = await answers.busy(asking("application/json"), "address_limit");
    const lost = answers.replicaLost(asking("application/json"));
    const plain = answers.noReplica(asking("*/*"), supervisor);

    expect([page.status, page.headers.get("retry-after")]).toEqual([503, "1"]);
    expect(await page.text()).toContain("The server is busy");
    expect([api.status, api.headers.get("retry-after")]).toEqual([429, "1"]);
    expect(await api.json()).toEqual({
      error: "base.error.tooManyRequests",
      statusCode: 429,
      data: { status: 429, seconds: 1 },
      details: "Too many requests from this address are under way.",
    });
    expect([lost.status, await lost.json()]).toMatchObject([502, { error: "base.error.serverUnavailable" }]);
    expect([plain.status, await plain.text()]).toEqual([503, "No healthy federation child is ready"]);
  });

  test("refuses a part of a file after a second and without a text, which a player would take for a part of it", async () => {
    const { answers } = answersOf();
    const part = new Request("http://localhost/clip.mp4", { headers: { accept: "*/*", range: "bytes=1000-" } });
    const askedAt = performance.now();
    const refused = await Promise.all([answers.busy(part, "answer_limit"), answers.busy(part, "address_limit")]);

    expect(performance.now() - askedAt).toBeGreaterThan(950);
    expect(refused.map((res) => [res.status, res.headers.get("retry-after"), res.body])).toEqual([
      [503, "1", null],
      [429, "1", null],
    ]);
    answers.stop();
  });

  test("counts by reason and status class", () => {
    const { answers } = answersOf();
    for (let idx = 0; idx < 3; idx++) void answers.busy(asking("*/*"), "limit");
    answers.tooLarge();
    answers.callerLeft();
    answers.count("answer_cut", 200);
    expect(answers.family().samples).toEqual([
      { labels: { reason: "limit", status_class: "5xx" }, value: 3 },
      { labels: { reason: "too_large", status_class: "4xx" }, value: 1 },
      { labels: { reason: "caller_left", status_class: "4xx" }, value: 1 },
      { labels: { reason: "answer_cut", status_class: "2xx" }, value: 1 },
    ]);
    answers.stop();
  });

  test("logs the first refusal at once and the ones that follow as one line, and nothing for a caller who left", async () => {
    GatewayAnswers.warnEveryMs = 60;
    const { answers, lines } = answersOf();
    answers.callerLeft();
    expect(lines).toEqual([]);
    for (let idx = 0; idx < 5; idx++) answers.noReplica(asking("*/*"), supervisor);
    void answers.busy(asking("*/*"), "limit");
    expect(lines).toEqual(["The gateway refused 1 no_replica request(s) since the last such line"]);
    await Bun.sleep(100);
    expect(lines.slice(1)).toEqual(["The gateway refused 4 no_replica, 1 limit request(s) since the last such line"]);
    await Bun.sleep(100);
    expect(lines).toHaveLength(2);
    answers.stop();
  });
});
