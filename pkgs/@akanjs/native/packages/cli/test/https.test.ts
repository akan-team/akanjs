import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fetchHttps } from "../src/lib/https.ts";
import { MavenMetadata } from "../src/lib/maven-metadata.ts";
import { resolveMaven } from "../src/lib/maven-resolve.ts";
import { pinFile } from "../src/lib/pinned-files.ts";
import { madeUpMaven, REPOSITORY } from "./fixtures/made-up-maven.ts";

const NAME = "AKAN_NATIVE_LOGIN_MAVEN_EXAMPLE_COM";
const LOGIN = "reader:made up: pass";
const HEADER = `Basic ${btoa(LOGIN)}`;
const names = [NAME, "AKAN_NATIVE_LOGIN_FILES_EXAMPLE_COM", "AKAN_NATIVE_LOGIN_MY__SHOP_EXAMPLE_COM_8443"];

afterEach(() => {
  for (const name of names) delete process.env[name];
});

/** Answers from `pages`: a string is where it leads to, a number the status. Writes down who was shown which login. */
function madeUpServers(pages: Record<string, string | number>) {
  const asked: [string, string | null][] = [];
  const fetcher = (async (url: string, init?: RequestInit) => {
    asked.push([url, new Headers(init?.headers).get("authorization")]);
    const page = pages[url] ?? 200;
    return typeof page === "number"
      ? new Response(`file of ${url}`, { status: page })
      : new Response("", { status: 302, headers: { location: page } });
  }) as unknown as typeof fetch;
  return { asked, fetcher };
}

describe("a login", () => {
  test("is shown to its own host, and to no other one on the way", async () => {
    process.env[NAME] = `${LOGIN}\n`;
    process.env.AKAN_NATIVE_LOGIN_FILES_EXAMPLE_COM = "other:login";
    const [first, moved, store] = [`${REPOSITORY}a.aar`, `${REPOSITORY}b.aar`, "https://files.example.com/b?signed=1"];
    const { asked, fetcher } = madeUpServers({ [first]: "/b.aar", [moved]: store });
    expect((await fetchHttps(first, fetcher)).ok).toBe(true);
    expect(asked).toEqual([
      [first, HEADER],
      [moved, HEADER],
      [store, null],
    ]);
  });

  test("belongs to the whole host: another port, a longer name or a dash in place of a dot is another one", async () => {
    process.env[NAME] = LOGIN;
    process.env.AKAN_NATIVE_LOGIN_MY__SHOP_EXAMPLE_COM_8443 = "shop:login";
    const { asked, fetcher } = madeUpServers({});
    const urls = [
      "https://maven.example.com:8443/a",
      "https://maven.example.com.example.org/a",
      "https://maven-example.com/a",
      "https://my.shop.example.com:8443/a",
      "https://my-shop.example.com:8443/a",
    ];
    for (const url of urls) await fetchHttps(url, fetcher);
    expect(asked.map(([, login]) => login)).toEqual([null, null, null, null, `Basic ${btoa("shop:login")}`]);
  });

  test("is not sent once an address on the way is not https", async () => {
    process.env[NAME] = LOGIN;
    const { asked, fetcher } = madeUpServers({ [`${REPOSITORY}a`]: "http://maven.example.com/a" });
    expect(await fetchHttps(`${REPOSITORY}a`, fetcher).catch(String)).toContain("is not https");
    expect(asked).toHaveLength(1);
  });

  test("that is missing, refused or not written as one is named by its variable, never by what is in it", async () => {
    const said = async (url: string, pages: Record<string, string | number>) =>
      await fetchHttps(url, madeUpServers(pages).fetcher).then(() => "read", String);
    const url = `${REPOSITORY}a.pom`;
    expect(await said(url, { [url]: 401 })).toContain(
      `asks for a login; put the login for maven.example.com into ${NAME} as "<user>:<password>"`,
    );
    const store = "https://files.example.com/a";
    expect(await said(url, { [url]: store, [store]: 401 })).toContain(`it leads to ${store}, which asks for a login`);
    process.env[NAME] = LOGIN;
    const refused = await said(url, { [url]: 401 });
    expect(refused).toContain(`refuses the login in ${NAME}`);
    process.env[NAME] = "made up: pass".replace(":", "");
    const unclear = await said(url, {});
    expect(unclear).toContain(`${NAME} must hold "<user>:<password>"`);
    for (const message of [refused, unclear])
      for (const secret of ["pass", btoa(LOGIN)]) expect(message.replaceAll("<password>", "")).not.toContain(secret);
  });

  test("opens a repository, whose library is locked and kept without a trace of it", async () => {
    const { fetcher: open } = madeUpMaven({ "org.example:a:1.0": {} });
    const closed = (async (url: string, init?: RequestInit) =>
      new Headers(init?.headers).get("authorization") === HEADER
        ? await open(url)
        : new Response("", { status: 404 })) as unknown as typeof fetch;
    const resolve = async () =>
      await resolveMaven(
        ["org.example:a:1.0"],
        new MavenMetadata([{ url: REPOSITORY, groups: ["org.example"] }], closed),
        { kotlin: "2.4.20" },
      );
    expect(await resolve().catch(String)).toContain(
      `is not in ${REPOSITORY}\nIf it is shown only after a login, put the login for maven.example.com into ${NAME}`,
    );
    process.env[NAME] = LOGIN;
    const { libraries } = await resolve();
    const [library] = libraries;
    const url = library?.file?.url ?? "";
    expect(url).toBe(`${REPOSITORY}org/example/a/1.0/a-1.0.aar`);
    const cache = mkdtempSync(join(tmpdir(), "akan-native-login-"));
    const kept = await pinFile({ label: "a", fileName: "a.aar", url }, cache, closed);
    expect(readdirSync(join(cache, "files"))).toEqual([kept.sha256]);
    const written = readdirSync(cache, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile());
    for (const entry of written) {
      const text = readFileSync(join(entry.parentPath, entry.name), "latin1");
      for (const secret of [LOGIN, btoa(LOGIN)]) expect(text).not.toContain(secret);
    }
    expect(JSON.stringify(libraries)).not.toContain("reader");
  });
});
