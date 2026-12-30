import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { until } from "../../../pkgs/akanjs/test/until";
import { OpenPage } from "./OpenPage";
import { Person } from "./Person";
import { otherSide, type SideName } from "./Side";
import type { BuildName } from "./SidesWorkspace";
import { TwoSides } from "./TwoSides";

setDefaultTimeout(60_000);

const at = "2026-01-02T03:04:05.678Z";
const isDocument = (path: string) => /^\/en(?:\/|$)/.test(path);

describe.if(TwoSides.areBuilt)("a page of one version, and servers of the other", () => {
  let sides: TwoSides;
  let person: Person;

  beforeAll(async () => {
    sides = await TwoSides.open("cluster");
    await sides.startBoth();
    person = await Person.signUp(sides, "old");
    await sides.addParcel("old", "first", "front");
  });
  afterAll(async () => await sides?.close());

  test.each<[SideName, SideName]>([
    ["old", "new"],
    ["new", "old"],
  ])("a page of the %s one goes on with the %s one", async (own, other) => {
    const { balancer } = sides;
    balancer.to = own;
    const page = await OpenPage.open(`${balancer.origin}/en`);
    try {
      await page.untilItAnswers();
      expect(await page.run<string>("document.querySelector('#nav').dataset.side")).toBe(own);
      await page.untilShown("document.querySelectorAll('.parcel').length");
      await page.run("void (window.stays = 1)");
      await page.run(
        `void (window.heard = [], sides.fetch.subscribeHeardStop("${own}", (stop) => heard.push(stop.place)))`,
      );

      balancer.to = other;
      balancer.drop(own);
      expect(await page.run<string>("sides.fetch.whichSide()")).toBe(other);
      const stop = `{ place: "gate", at: "${at}", weights: new Map([["kg", 3]]), note: null }`;
      expect(await page.run<boolean>(`sides.fetch.keepStop("page of ${own}", ${stop})`)).toBe(true);
      const kept = `sides.fetch.keptStop("page of ${own}").then((stop) => [stop.place, stop.weights.get("kg"), stop.at.toISOString()])`;
      expect(await page.run<unknown[]>(kept)).toEqual(["gate", 3, at]);

      const signIn = `sides.fetch.signinWithPassword("${person.accountId}", "${Person.password}")`;
      expect(await page.run<string>(`${signIn}.then(() => sides.fetch.getSelf()).then(({ id }) => id)`)).toBe(
        person.id,
      );
      const refresh = "sides.fetch.refreshJwt(null, null).then(() => sides.fetch.getSelf()).then(({ id }) => id)";
      expect(await page.run<string>(refresh)).toBe(person.id);

      const file = `new File(["hello"], "a.txt", { type: "text/plain" })`;
      const upload = `sides.fetch.addFiles([${file}], JSON.stringify([{ lastModifiedAt: new Date(), size: 5 }]), "test", null)`;
      const fileId = await page.run<string>(`${upload}.then(([{ id }]) => id)`);
      const stored = await until(async () => {
        const { data } = await person.ask(own, `file/file/${fileId}`);
        return data.status === "active" && data;
      });
      expect(stored).toMatchObject({ filename: "a.txt", size: 5 });
      const headers = { cookie: person.cookie };
      const bytes = await fetch(new URL(String(stored.url), sides[own].origin), { headers });
      expect(await bytes.text()).toBe("hello");

      const before = await page.run<number>("document.querySelectorAll('.parcel').length");
      await sides.addParcel("old", "live", "front");
      await sides.addParcel("new", "live", "front");
      await page.press("#add");
      await page.untilShown(`document.querySelectorAll('.parcel').length === ${before + 3}`);
      const told = { place: "told", at, weights: {} };
      for (const side of ["old", "new"] as const) await sides.ask(side, "parcel/tellStop", { room: own, stop: told });
      await page.untilShown("heard.length === 2");
      expect(await page.shows("window.stays")).toBe(true);

      for (const [press, shown] of [
        ["#to-about", "#about"],
        ["#to-terms", "#terms"],
        ["#to-home", "#home"],
        [".parcel", "#parcel"],
      ] as const) {
        await page.press(press);
        await page.untilShown(`window.sides && document.querySelector("${shown}")`);
      }
      expect(await page.run<string>("document.querySelector('#nav').dataset.side")).toBe(other);
      await page.back();
      await page.untilShown(`window.sides && document.querySelector("#home")`);
    } finally {
      page.close();
    }
  });
});

//* The server that wrote the page is taken away before its scripts were asked for, and nothing has them any more. Two
//* versions may share them, as right after a release; two builds of the app never do.
describe.if(TwoSides.areBuilt)("a page whose server is gone before its scripts were asked for", () => {
  const isLate = TwoSides.areBuilt && TwoSides.isReleasedAfter("4.0.2");
  test.each<[string, SideName, Record<SideName, BuildName>]>([
    ["version", isLate ? "new" : "old", { old: "old", new: "new" }],
    ["build of the app", "new", { old: "new", new: "next" }],
  ])("loads again where the other %s does not have them, and answers", async (kind, to, builds) => {
    const sides = await TwoSides.open("single", { builds, env: { AKAN_CLIENT_FILES_SHARED: "false" } });
    await using _ = { [Symbol.asyncDispose]: async () => await sides.close() };
    await sides.startBoth();
    const { balancer } = sides;
    const from = otherSide[to];
    const html = await (await fetch(`${sides[from].origin}/en`)).text();
    const scripts = [...new Set(html.match(/\/_akan\/[^"'\\\s,]+\.js/g))];
    expect(scripts).not.toEqual([]);
    const isThere = await Promise.all(scripts.map(async (script) => (await fetch(sides[to].origin + script)).ok));
    const isLost = isThere.includes(false);
    if (kind !== "version") expect(isLost).toBe(true);
    balancer.to = from;
    balancer.after = { path: /^\/en$/, to };
    const asked = balancer.answered.length;
    const page = await OpenPage.open(`${balancer.origin}/en`);
    try {
      await page.untilItAnswers();
      const documents = balancer.answered.slice(asked).filter(({ path }) => isDocument(path));
      expect(documents.map(({ side }) => side)).toEqual(isLost ? [from, to] : [from]);
    } finally {
      page.close();
    }
  });
});
