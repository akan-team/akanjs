import { describe, expect, test } from "bun:test";
import { mavenProblems } from "../src/lib/maven-manifest.ts";
import { MavenMetadata } from "../src/lib/maven-metadata.ts";
import { resolveMaven } from "../src/lib/maven-resolve.ts";
import { compareVersions, isWithin } from "../src/lib/maven-version.ts";
import { loadMavenLock } from "../src/lib/maven.ts";
import { madeUpMaven, REPOSITORY } from "./fixtures/made-up-maven.ts";
import { recordedMaven, VENDOR_REPOSITORIES, VENDOR_SETS } from "./fixtures/recorded-maven.ts";

const kotlin = "2.4.20";

describe("Gradle's version order", () => {
  test("numbers beat words, words have their places, longer beats shorter only with a number", () => {
    const order = ["1.0-dev", "1.0-alpha01", "1.0-beta2", "1.0-rc1", "1.0", "1.0.1", "1.2", "1.10", "9999.0-empty"];
    expect([...order].reverse().sort(compareVersions)).toEqual(order);
  });

  test("ranges", () => {
    const inside = (range: string) => ["1.0", "1.5", "2.0"].filter((version) => isWithin(version, range));
    expect(inside("[1.5]")).toEqual(["1.5"]);
    expect(inside("[1.0,2.0)")).toEqual(["1.0", "1.5"]);
    expect(inside("(1.0,)")).toEqual(["1.5", "2.0"]);
    expect(inside("1.+")).toEqual([]);
  });
});

describe("recorded repositories", () => {
  test("the sets akanjs ships come out as they are locked: every file, POM and licence", async () => {
    const lock = loadMavenLock();
    const metadata = new MavenMetadata([], recordedMaven().fetcher);
    for (const closure of lock.closures) {
      const { libraries } = await resolveMaven(closure.roots, metadata, { kotlin });
      expect(libraries.map((l) => l.coordinate)).toEqual([...closure.artifacts].sort());
      for (const { coordinate, file, pom, licenses, licensesFrom } of libraries) {
        const locked = lock.artifacts[coordinate];
        const resolved = { pom, licenses, licensesFrom, ...file, sha256: file.sha256 ?? locked?.sha256 };
        expect({ ...resolved, size: locked?.size } as typeof locked).toEqual(locked);
      }
    }
  });

  test("two sets resolved together keep libraries in step that the higher of two locks would part", async () => {
    const metadata = new MavenMetadata(VENDOR_REPOSITORIES, recordedMaven().fetcher);
    const push = loadMavenLock().closures[0]?.roots ?? [];
    const versions = async (roots: string[]) => {
      const { libraries } = await resolveMaven(roots, metadata, { kotlin });
      return new Map(libraries.map((l) => [l.key, l.version]));
    };
    const both = await versions([...push, ...VENDOR_SETS.kakao]);
    expect(both).toEqual(await versions([...VENDOR_SETS.kakao, ...push]));
    const [core, android] = ["core-jvm", "android"].map((name) => `org.jetbrains.kotlinx:kotlinx-coroutines-${name}`);
    const inStep = (set: Map<string, string>) => [set.get(core ?? ""), set.get(android ?? "")];
    expect(inStep(await versions(push))).toEqual(["1.9.0", undefined]);
    expect(inStep(await versions(VENDOR_SETS.kakao))).toEqual(["1.6.4", "1.6.4"]);
    expect(inStep(both)).toEqual(["1.9.0", "1.9.0"]);
  });

  test("a vendor's group is asked for in the vendor's repository only, and nothing else is", async () => {
    const { fetcher, asked } = recordedMaven();
    const { libraries } = await resolveMaven(VENDOR_SETS.kakao, new MavenMetadata(VENDOR_REPOSITORIES, fetcher), {
      kotlin,
    });
    expect(libraries).toHaveLength(67);
    const own = asked.filter((url) => url.includes("/com/kakao/sdk/"));
    expect(own.length).toBeGreaterThan(0);
    expect(new Set(own.map((url) => new URL(url).host))).toEqual(new Set(["devrepo.kakao.com"]));
    expect(asked.filter((url) => url.startsWith("https://devrepo.kakao.com/"))).toEqual(own);
  });
});

const NAMED =
  "<dependency><groupId>org.example</groupId><artifactId>../../../x</artifactId><version>1.0</version></dependency>";

/** What a repository is asked that has `pom` and `gradle` for the first name and something for every other. */
const answered = async (roots: string[], pom: string, gradle = "") => {
  const asked: string[] = [];
  const fetcher = (async (url: string) => {
    asked.push(url);
    return new Response(url.endsWith(".module") ? gradle : asked.length === 1 ? pom : "<project></project>");
  }) as unknown as typeof fetch;
  const metadata = new MavenMetadata([{ url: REPOSITORY, groups: ["org.example"] }], fetcher);
  return { refused: await resolveMaven(roots, metadata, { kotlin }).then(() => "", String), asked };
};

describe("a made-up repository", () => {
  const resolve = async (libraries: Parameters<typeof madeUpMaven>[0], roots: string[], floor: string[] = []) => {
    const metadata = new MavenMetadata([{ url: REPOSITORY, groups: ["org.example"] }], madeUpMaven(libraries).fetcher);
    return await resolveMaven(roots, metadata, { kotlin, floor }).then(
      (r) => r.libraries.map((l) => l.coordinate),
      (error) => String(error),
    );
  };

  test("the highest version asked for wins, and what only the lower one needed goes", async () => {
    const libraries = {
      "org.example:a:1.0": { dependencies: ["org.example:c:1.0"] },
      "org.example:b:1.0": { dependencies: ["org.example:c:2.0"] },
      "org.example:c:1.0": { dependencies: ["org.example:old:1.0"] },
      "org.example:c:2.0": {},
      "org.example:old:1.0": {},
    };
    const roots = ["org.example:a:1.0", "org.example:b:1.0"];
    expect(await resolve(libraries, roots)).toEqual(["org.example:a:1.0", "org.example:b:1.0", "org.example:c:2.0"]);
    expect(await resolve(libraries, ["org.example:a:1.0"], ["org.example:c:2.0", "org.example:old:3.0"])).toEqual([
      "org.example:a:1.0",
      "org.example:c:2.0",
    ]);
  });

  test("one exact version against a higher one names both askers, until a plugin decides", async () => {
    const libraries = {
      "org.example:a:1.0": { dependencies: ["org.example:c:[1.0]"] },
      "org.example:b:1.0": { dependencies: ["org.example:c:2.0"] },
      "org.example:c:1.0": {},
      "org.example:c:2.0": {},
    };
    const roots = ["org.example:a:1.0", "org.example:b:1.0"];
    const refused = await resolve(libraries, roots);
    expect(refused).toContain("org.example:a:1.0 accepts only org.example:c [1.0]");
    expect(refused).toContain("org.example:b:1.0 asks for 2.0");
    expect(await resolve(libraries, [...roots, "org.example:c:2.0"])).toHaveLength(3);
  });

  test("a range is never answered with the newest version of the day", async () => {
    const libraries = { "org.example:a:1.0": { dependencies: ["org.example:c:[1.0,2.0)"] }, "org.example:c:1.5": {} };
    expect(await resolve(libraries, ["org.example:a:1.0"])).toContain("accepts only org.example:c [1.0,2.0)");
    expect(await resolve(libraries, ["org.example:a:1.0", "org.example:c:1.5"])).toHaveLength(2);
  });

  test("a library that is nowhere is named with who asks for it and where it was looked for", async () => {
    const refused = await resolve({ "org.example:a:1.0": { dependencies: ["org.example:gone:3.0"] } }, [
      "org.example:a:1.0",
    ]);
    expect(refused).toContain("org.example:gone:3.0, which org.example:a:1.0 asks for");
    expect(refused).toContain(REPOSITORY);
  });

  test.each([
    ["dependency", `<dependencies>${NAMED}</dependencies>`],
    ["parent", `<parent>${NAMED.replace(/<\/?dependency>/g, "")}</parent>`],
    [
      "platform",
      `<dependencyManagement><dependencies>${NAMED.replace("</dep", "<scope>import</scope></dep")}</dependencies></dependencyManagement>`,
    ],
  ])("a %s has a name and a version before it is asked for", async (_, named) => {
    const { asked, refused } = await answered(["org.example:a:1.0"], `<project>${named}</project>`);
    expect(refused).toContain('"org.example:../../../x:1.0"');
    expect(refused).toContain("org.example:a:1.0");
    expect(asked).toHaveLength(1);
  });

  test.each(["dependencies", "available-at"])("nor does a Gradle file's %s name a file otherwise", async (part) => {
    const at = { group: "org.example", module: "b", version: "1/../../../../x" };
    const variant = {
      attributes: { "org.gradle.usage": "java-runtime" },
      ...(part === "available-at" ? { [part]: at } : { [part]: [{ ...at, version: { requires: at.version } }] }),
    };
    const pom = "<project><!-- published-with-gradle-metadata --></project>";
    const { asked, refused } = await answered(["org.example:a:1.0"], pom, JSON.stringify({ variants: [variant] }));
    expect(refused).toContain('"org.example:b:1/../../../../x", which org.example:a:1.0 asks for');
    expect(asked).toHaveLength(2);
  });

  test("a repository that does not answer stops it: another one could hold something else", async () => {
    const failing = (async () => new Response("", { status: 400 })) as unknown as typeof fetch;
    const refused = await resolveMaven(["org.example:a:1.0"], new MavenMetadata([], failing), { kotlin }).catch(String);
    expect(refused).toContain("HTTP 400");
  });
});

test("what a plugin's manifest may ask for", () => {
  const maven = (root: unknown) => mavenProblems({ maven: [root] }).length;
  expect(["a.b:c:1.0", "a.b:c:33.4.8-android"].map(maven)).toEqual([0, 0]);
  expect(["a.b:c", "a.b:c:1.+", "a.b:c:[1.0,2.0)", "a.b:c:1.0-SNAPSHOT", "a/b:c:1", "a:..:1", 3].map(maven)).toEqual(
    Array.from({ length: 7 }, () => 1),
  );
  const at = (repository: unknown) => mavenProblems({ mavenRepositories: [repository] })[0];
  expect(at({ url: "https://maven.example.com/x", groups: ["com.example"] })).toBeUndefined();
  expect(at({ url: "http://maven.example.com/", groups: ["com.example"] })).toContain("https");
  expect(at({ url: "https://name:word@maven.example.com/", groups: ["com.example"] })).toContain("user name");
  expect(at({ url: "https://maven.example.com/" })).toContain("groups");
  expect(at({ url: "https://maven.example.com/", groups: ["com.example"], key: "x" })).toContain("unknown keys: key");
});
