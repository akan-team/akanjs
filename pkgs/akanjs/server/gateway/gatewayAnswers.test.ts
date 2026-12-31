import { afterAll, afterEach, describe, expect, test } from "bun:test";
import path from "node:path";
import type { Logger } from "akanjs/common";
import { TestFolders } from "akanjs/test/testFolders";
import { DevBuildAnswers } from "./devBuildAnswers";
import { GatewayAnswers } from "./gatewayAnswers";

const { warnEveryMs } = GatewayAnswers;
const i18nKeys = ["AKAN_PUBLIC_DEFAULT_LOCALE", "AKAN_PUBLIC_LOCALES", "AKAN_PUBLIC_LOCALE_PREFIX"] as const;
const i18nEnv = i18nKeys.map((key) => [key, process.env[key]] as const);
const speak = (...values: string[]) =>
  i18nKeys.forEach((key, idx) => {
    process.env[key] = values[idx];
  });
afterEach(() => {
  GatewayAnswers.warnEveryMs = warnEveryMs;
  for (const [key, value] of i18nEnv)
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
});

const answersOf = () => {
  const lines: string[] = [];
  const answers = new GatewayAnswers({ warn: (line: string) => lines.push(line) } as unknown as Logger);
  return { answers, lines };
};

const asking = (accept: string, path = "/orders") => new Request(`http://localhost${path}`, { headers: { accept } });
const folder = TestFolders.make("akan-gateway-answers");
afterAll(async () => await folder.remove());
const devConfig = { artifactDir: path.join(folder.dir, "none"), prefix: "/api" };
const supervisor = { crashLoopDetail: () => null };

describe("GatewayAnswers", () => {
  test("answers each caller in the form it reads, with a wait where there is one to name", async () => {
    const { answers } = answersOf();
    const page = await answers.busy(asking("text/html"), "limit");
    const api = await answers.busy(asking("application/json"), "address_limit");
    const lost = answers.replicaLost(asking("application/json"));
    const plain = answers.noReplica(asking("*/*"), supervisor);

    expect([page.status, page.headers.get("retry-after")]).toEqual([503, "1"]);
    const html = await page.text();
    expect(html).toContain("The server is busy");
    expect(html).toContain('<meta name="viewport" content="width=device-width, initial-scale=1" />');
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

  test("a boot that lacks a package names the install, and any other failed boot the save", async () => {
    const { answers } = answersOf();
    answers.dev = new DevBuildAnswers(devConfig);
    const pageOf = async (crashDetail: string) =>
      await answers.noReplica(asking("text/html"), { crashLoopDetail: () => crashDetail }).text();

    const missing = await pageOf("Cannot find package 'pretty-ms' imported from /srv/app/lib/task/task.service.ts");
    expect(missing).toContain("Run `bun install`, or `bun add pretty-ms` if no package.json lists it.");
    expect(missing).not.toContain("Fix the error and save");
    for (const other of ["Unexpected token", "Cannot find module 'react/zz' imported from /srv/app/lib/a.ts"])
      expect(await pageOf(other)).toContain("Fix the error and save");
  });

  describe("a page", () => {
    const pageAt = (path: string, headers: Record<string, string> = {}) =>
      new Request(`http://localhost${path}`, { headers: { accept: "text/html", ...headers } });
    const wordsOf = async (response: Response | Promise<Response>) => {
      const html = await (await response).text();
      const textOf = (tag: string) => new RegExp(`<${tag}>([^<]*)</${tag}>`).exec(html)?.[1];
      return { lang: /<html lang="([^"]*)">/.exec(html)?.[1], title: textOf("title"), heading: textOf("h1") };
    };
    const languageOf = async (path: string, headers: Record<string, string> = {}) =>
      (await wordsOf(answersOf().answers.replicaLost(pageAt(path, headers)))).lang;

    test("comes in the language of its address, all of it", async () => {
      speak("en", "en,ko", "always");
      const { answers } = answersOf();
      const asked = (path: string) => [
        answers.noReplica(pageAt(path), supervisor),
        answers.replicaLost(pageAt(path)),
        answers.relayFailed(pageAt(path)),
        answers.busy(pageAt(path), "limit"),
        answers.busy(pageAt(path), "answer_limit"),
        answers.busy(pageAt(path), "address_limit"),
        answers.noReplica(pageAt(path), { crashLoopDetail: () => "boom" }),
      ];
      expect(await Promise.all(asked("/ko/orders").map(wordsOf))).toEqual(
        [
          "서버를 시작하고 있습니다",
          "서버와의 연결이 끊겼습니다",
          "서버가 응답하지 않습니다",
          "서버가 혼잡합니다",
          "서버가 혼잡합니다",
          "서버가 혼잡합니다",
          "서버를 시작하지 못했습니다",
        ].map((heading) => ({ lang: "ko", title: heading, heading })),
      );
      for (const page of asked("/ko/orders")) {
        const shown = (await (await page).text())
          .replace(/<(script|style)>[\s\S]*?<\/\1>/g, "")
          .replace(/<[^>]*>/g, "");
        expect(shown.replace("boom", "").replace("IP", "")).not.toMatch(/[A-Za-z]/);
      }
      for (const page of asked("/en/orders")) {
        const html = await (await page).text();
        expect(html).toContain('<html lang="en">');
        expect(html).not.toMatch(/[가-힣]/);
      }
    });

    test("whose address names no language goes by the kept choice, then Accept-Language, as a page's redirect does", async () => {
      speak("en", "en,ko", "always");
      const korean = { "accept-language": "ko-KR,ko;q=0.9" };
      expect(await languageOf("/orders", korean)).toBe("ko");
      expect(await languageOf("/en/orders", korean)).toBe("en");
      expect(await languageOf("/orders", { ...korean, cookie: "akan-lang=en" })).toBe("en");
      expect(await languageOf("/orders", { cookie: "akan-lang=ko" })).toBe("ko");
      expect(await languageOf("/orders")).toBe("en");
    });

    test("without a prefix is in the default language where the app leaves that one out of its addresses", async () => {
      speak("ko", "ko,en", "as-needed");
      expect(await languageOf("/orders", { "accept-language": "en" })).toBe("ko");
      expect(await languageOf("/en/orders", { "accept-language": "ko" })).toBe("en");
    });

    test("in a language akanjs has no words in reads in the app's default one, else in English", async () => {
      speak("ko", "ko,ja", "always");
      expect(await languageOf("/ja/orders")).toBe("ko");
      speak("ja", "ja,fr", "always");
      expect(await languageOf("/ja/orders")).toBe("en");
    });

    test("is the only answer that changes: a program reads the same words in every language", async () => {
      speak("ko", "ko,en", "always");
      const { answers } = answersOf();
      const program = (accept: string) =>
        new Request("http://localhost/ko/orders", { headers: { accept, "accept-language": "ko" } });
      const api = answers.noReplica(program("application/json"), supervisor);
      expect(await api.json()).toEqual({
        error: "base.error.serverUnavailable",
        statusCode: 503,
        data: { status: 503 },
        details: "No healthy federation child is ready",
      });
      expect(await answers.relayFailed(program("*/*")).text()).toBe(
        "The gateway could not hand the request to a replica.",
      );
      const busy = await answers.busy(pageAt("/ko/orders"), "limit");
      expect([busy.status, busy.headers.get("retry-after"), busy.headers.get("cache-control")]).toEqual([
        503,
        "1",
        "no-store",
      ]);
    });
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

  describe("a build that failed under `akan start`", () => {
    const bare = () => new Response(null, { status: 404 });
    const failing = (config = devConfig) => {
      const { answers } = answersOf();
      const dev = new DevBuildAnswers(config);
      answers.dev = dev;
      const seen = async (req: Request, response = bare()) => {
        const answer = answers.orFailedBuild(req, response);
        return [answer.status, await answer.text()] as const;
      };
      return { dev, seen, fail: (message: string) => dev.noteBuild({ phase: "pages", ok: false, message }) };
    };

    test("is shown to a browser in place of a replica's empty 404", async () => {
      const { seen, fail } = failing();
      expect(await seen(asking("text/html"))).toEqual([404, ""]);

      fail("Boot build failed: Unexpected }");
      const [status, page] = await seen(asking("text/html"));
      expect(status).toBe(503);
      expect(page).toContain("The app did not build");
      expect(page).toContain("Boot build failed: Unexpected }");
      expect(page).toContain("Fix the error and save");
      expect(await seen(asking("application/json"))).toEqual([404, ""]);
      expect(await seen(asking("text/html"), new Response("ok"))).toEqual([200, "ok"]);

      fail('Could not resolve: "@scope/kit/deep"');
      expect((await seen(asking("text/html")))[1]).toContain("bun add @scope/kit");
    });

    test("leaves a 404 the app has words for, and a path no page has", async () => {
      const { seen, fail } = failing();
      fail("Unexpected }");
      const missing = () => Response.json({ error: "user.error.notFound" }, { status: 404 });
      const html = () => new Response("<p>No such page</p>", { status: 404, headers: { "content-type": "text/html" } });
      expect(await seen(asking("text/html"), missing())).toEqual([404, '{"error":"user.error.notFound"}']);
      expect(await seen(asking("text/html"), html())).toEqual([404, "<p>No such page</p>"]);
      for (const path of ["/api", "/api/nope", "/files/report.pdf"])
        expect(await seen(asking("text/html", path))).toEqual([404, ""]);
      expect((await seen(asking("text/html", "/apiary")))[0]).toBe(503);
    });

    test("is not shown once a build was good, whether a status or the artifact alone tells of it", async () => {
      const told = failing();
      told.dev.noteBuild({ phase: "pages", ok: true });
      told.fail("Bundle failed");
      expect(await told.seen(asking("text/html"))).toEqual([404, ""]);

      await Bun.write(path.join(folder.dir, "base-artifact.json"), "{}\n");
      const booted = failing({ ...devConfig, artifactDir: folder.dir });
      booted.fail("Bundle failed");
      expect(await booted.seen(asking("text/html"))).toEqual([404, ""]);
    });
  });
});
