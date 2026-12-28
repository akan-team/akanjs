import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { OpenPage } from "./OpenPage";
import type { SideName } from "./Side";
import { TwoSides } from "./TwoSides";

setDefaultTimeout(60_000);

const isDocument = (path: string) => /^\/en(?:\/|$)/.test(path);
const isBuilt = (path: string) => path.startsWith("/_akan/");

const isDrawnOnce = async ({ balancer }: TwoSides) => {
  balancer.to = null;
  for (let round = 0; round < 8; round += 1) {
    const asked = balancer.answered.length;
    const page = await OpenPage.open(`${balancer.origin}/en`);
    try {
      await page.untilItAnswers();
      await page.untilShown("document.querySelectorAll('.parcel').length");
      const answered = balancer.answered.slice(asked);
      expect(answered.filter(({ path }) => isDocument(path))).toHaveLength(1);
      expect(answered.filter(({ path, status }) => isBuilt(path) && status !== 200)).toEqual([]);
    } finally {
      page.close();
    }
  }
  const servedBy = (side: SideName) => balancer.answered.filter((one) => isBuilt(one.path) && one.side === side);
  expect(servedBy("old").length).toBeGreaterThan(0);
  expect(servedBy("new").length).toBeGreaterThan(0);
};

//* A deploy of the app alone, behind a balancer that keeps nobody on one server.
describe.if(TwoSides.areBuilt).each([
  ["servers", "true"],
  ["gateways", "false"],
])("two builds of an app as %s, and a balancer that hands each request to either", (_, solo) => {
  let sides: TwoSides;

  beforeAll(async () => {
    sides = await TwoSides.open("cluster", { builds: { old: "new", new: "next" }, env: { AKAN_SOLO: solo } });
    await sides.startBoth();
    await sides.addParcel("old", "first", "front");
  });
  afterAll(async () => await sides?.close());

  test("a page is drawn once, with its scripts, its styles and its fonts, whoever is asked for them", async () => {
    await isDrawnOnce(sides);
  });

  //* Both have the same vendor files, so the tab stays, with components of the one beside state of the other.
  test.each<[SideName, SideName]>([
    ["old", "new"],
    ["new", "old"],
  ])("a page of the %s one moves to one of the %s one, with its state, texts and styles", async (own, other) => {
    const { balancer } = sides;
    const shown = {
      old: { hands: "sent 1", tally: "1", padding: "0px" },
      new: { hands: "handed in 1", tally: "1 none the next word", padding: "28px" },
    };
    balancer.to = own;
    const page = await OpenPage.open(`${balancer.origin}/en`);
    try {
      await page.untilItAnswers();
      await page.run("void (window.stays = 1, window.failed = [])");
      await page.run(
        `void ["error", "unhandledrejection"].map((type) => addEventListener(type, () => failed.push(type)))`,
      );
      await page.press("#add");
      await page.untilShown(`document.querySelector("#add").textContent === "${shown[own].hands}"`);
      balancer.to = null;
      balancer.next = { path: /^\/__rsc/, to: other };
      await page.press("#to-about");
      await page.untilShown("document.querySelector('#tally')");
      const { hands, tally, padding } = shown[other];
      await page.untilShown(`document.querySelector("#tally").textContent === "${tally}"`);
      await page.untilShown(`document.querySelector("#add").textContent === "${hands}"`);
      await page.untilShown(`getComputedStyle(document.querySelector("#nav")).paddingTop === "${padding}"`);
      expect(await page.run<unknown[]>("[stays, failed]")).toEqual([1, []]);
      balancer.to = other;
      if (other === "new") expect(await page.run<string>("sides.fetch.whichNext()")).toBe("next");
      await page.press("#to-home");
      await page.untilShown("document.querySelectorAll('.parcel').length");
      expect(await page.run<unknown[]>("[stays, failed]")).toEqual([1, []]);
    } finally {
      page.close();
    }
  });
});

//* 4.0.2 gives out the files of its own build alone.
test.if(TwoSides.areBuilt && TwoSides.isReleasedAfter("4.0.2"))(
  "a page of the last release or of this tree is drawn once, whichever of them is asked for its files",
  async () => {
    const sides = await TwoSides.open("cluster");
    await using _ = { [Symbol.asyncDispose]: async () => await sides.close() };
    await sides.old.start();
    //? Up to 4.0.4 a server takes the names it read at its start for all there are, for a second.
    if (!TwoSides.isReleasedAfter("4.0.4")) await Bun.sleep(1_000);
    await sides.new.start();
    await sides.addParcel("old", "first", "front");
    await isDrawnOnce(sides);
  },
);
