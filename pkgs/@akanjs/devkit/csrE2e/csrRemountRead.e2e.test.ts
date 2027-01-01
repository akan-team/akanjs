import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { CsrE2eHarness } from "./csrE2eHarness.fixture";

const HOME = "/e2e/stay/home";
const CURRENT = "#pageContainers > [data-page-type='current']";
interface Router {
  push: (href: string) => void;
  back: () => void;
}

describe.skipIf(!CsrE2eHarness.enabled)("a room under the app's frame in a browser (minimal, /e2e/stay)", () => {
  let csr: CsrE2eHarness;
  let opened: CsrE2eHarness | undefined;

  beforeAll(async () => {
    opened = await CsrE2eHarness.start({ app: "minimal" });
    csr = opened;
  }, 240_000);
  afterAll(async () => {
    await opened?.close();
  }, 60_000);

  //? Any page's address is written a task before React draws the page, which a busy machine shows for a frame or more.
  const heldMs = 100;
  /** The address and the room under it over the next while, each that stays for `heldMs`. */
  const seenOver = async (moves: [atMs: number, href: string | null][], watchMs: number) => {
    await csr.evaluate(
      (steps: [number, string | null][], watch: number, current: string, held: number) => {
        const seen: string[] = [];
        const host = globalThis as unknown as { __e2eSeen: string[]; __AKAN_ROUTER__: Router };
        host.__e2eSeen = seen;
        const start = performance.now();
        let last = { line: "", since: start };
        const look = () => {
          const at = location.pathname.split("/").at(-1);
          const drawn = document.querySelector<HTMLElement>(`${current} [data-e2e="item-id"]`)?.textContent;
          const line = `${at}: ${drawn || "-"}`;
          const now = performance.now();
          if (last.line !== line) last = { line, since: now };
          if (seen.at(-1) !== line && now - last.since >= held) seen.push(line);
          if (now - start < watch) requestAnimationFrame(look);
        };
        requestAnimationFrame(look);
        for (const [atMs, href] of steps)
          setTimeout(() => (href ? host.__AKAN_ROUTER__.push(href) : host.__AKAN_ROUTER__.back()), atMs);
      },
      moves,
      watchMs,
      CURRENT,
      heldMs,
    );
    await Bun.sleep(watchMs + 200);
    return await csr.evaluate(() => (globalThis as unknown as { __e2eSeen: string[] }).__e2eSeen);
  };
  const reads = async () => await csr.evaluate(() => (globalThis as { __e2eReads?: string[] }).__e2eReads ?? []);
  const place = async (top?: number) =>
    await csr.evaluate(
      (current: string, to: number | null) => {
        const page = document.querySelector<HTMLElement>(`${current} .akan-page-content`);
        if (to !== null) page?.scrollTo(0, to);
        return page?.scrollTop;
      },
      CURRENT,
      top ?? null,
    );
  /** Where each room stands as it is drawn, over every frame of a push or, without `href`, of a Back. */
  const placesOver = async (href: string | null, watchMs: number) => {
    await csr.evaluate(
      (to: string | null, watch: number, current: string) => {
        const seen = new Set<string>();
        const host = globalThis as unknown as { __e2ePlaces: Set<string>; __AKAN_ROUTER__: Router };
        host.__e2ePlaces = seen;
        const start = performance.now();
        const look = () => {
          //? React hides the page left at once, and writes that it is no longer the current one a render later.
          const shown = [...document.querySelectorAll(current)].find((page) => page.getClientRects().length > 0);
          const drawn = shown?.querySelector('[data-e2e="item-id"]')?.textContent;
          if (drawn) seen.add(`${drawn} at ${shown?.querySelector(".akan-page-content")?.scrollTop}`);
          if (performance.now() - start < watch) requestAnimationFrame(look);
        };
        //? Before the move, which a slow machine makes sooner than the first frame.
        look();
        if (to) host.__AKAN_ROUTER__.push(to);
        else host.__AKAN_ROUTER__.back();
      },
      href,
      watchMs,
      CURRENT,
    );
    await Bun.sleep(watchMs + 200);
    return await csr.evaluate(() => [...(globalThis as unknown as { __e2ePlaces: Set<string> }).__e2ePlaces]);
  };
  const mountId = async () => (await csr.probe("stay-room"))?.mountId;

  test("turns to the next room in one step, mounted once, and ends on the last of four quick presses", async () => {
    await csr.open("/e2e/stay/room/a");
    await csr.waitForText(`${CURRENT} [data-e2e="item-id"]`, ["a"], { timeout: 10_000 });
    const mounted = await mountId();
    expect(await seenOver([[150, "/e2e/stay/room/b"]], 1_500)).toEqual(["a: a", "b: b"]);
    const presses = ["c", "a", "c", "b"].map((id, idx): [number, string] => [idx * 80, `/e2e/stay/room/${id}`]);
    expect((await seenOver(presses, 2_000)).at(-1)).toBe("b: b");
    expect(await mountId()).toBe(mounted as string);
  }, 60_000);

  for (const kind of ["still", "room"]) {
    const room = (id: string) => `/e2e/stay/${kind}/${id}`;
    const openAt = async (id: string) => {
      await csr.open(room(id));
      await csr.waitForText(`${CURRENT} [data-e2e="item-id"]`, [id], { timeout: 10_000 });
    };

    test(`${kind}: gone back to over another page never shows the other room`, async () => {
      await openAt("a");
      await csr.navigate(HOME);
      await csr.navigate(room("b"), "push", { settleMs: 1_000 });
      await csr.back({ settleMs: 1_000 });
      const seen = await seenOver([[0, null]], 2_500);
      expect(seen.at(-1)).toBe("a: a");
      expect(seen).not.toContain("a: b");
    }, 60_000);

    test.each([20, 80])(
      `${kind}: two Backs pressed %i ms apart go back twice`,
      async (apart) => {
        await openAt("a");
        for (const id of ["b", "c"]) await csr.navigate(room(id), "push", { settleMs: 1_000 });
        const seen = await seenOver(
          [
            [50, null],
            [50 + apart, null],
          ],
          2_000,
        );
        expect(seen.at(-1)).toBe("a: a");
      },
      60_000,
    );

    test(`${kind}: is drawn at its own place in every frame, on the way there and back`, async () => {
      await openAt("a");
      await place(700);
      await Bun.sleep(300);
      expect(await placesOver(room("b"), 1_200)).toEqual(["a at 700", "b at 0"]);
      await place(300);
      await Bun.sleep(300);
      expect(await placesOver(null, 1_800)).toEqual(["b at 300", "a at 700"]);
      await Bun.sleep(300);
      expect(await placesOver(room("b"), 1_200)).toEqual(["a at 700", "b at 300"]);
    }, 60_000);

    test(`${kind}: opened again from another page is read again`, async () => {
      await openAt("a");
      await csr.navigate(HOME);
      const before = (await reads()).length;
      await csr.navigate(room("a"), "push", { settleMs: 1_500 });
      expect((await reads()).slice(before)).toEqual(["a"]);
    }, 60_000);

    test(`${kind}: keeps its place when the visitor moves on before it is read again`, async () => {
      await openAt("a");
      await place(700);
      await csr.navigate(room("b"), "push", { settleMs: 1_000 });
      await place(40);
      await seenOver(
        [
          [0, null],
          [150, room("c")],
        ],
        2_000,
      );
      await csr.back({ settleMs: 1_500 });
      expect([await csr.currentPath().then((path) => path.split("?")[0]), await place()]).toEqual([
        `/en${room("a")}`,
        700,
      ]);
    }, 60_000);
  }

  const set = async (values: { __e2eMs?: { [id: string]: number }; __e2eWritesMs?: number; __e2eGrowsMs?: number }) =>
    await csr.evaluate((given: object) => void Object.assign(globalThis, given), values);

  test.each([100, 2_600])(
    "a room most of which comes late is back where it was left, read again in %i ms",
    async (readMs) => {
      await csr.open("/e2e/stay/growing/a");
      await csr.waitForText(`${CURRENT} [data-e2e="item-id"]`, ["a"], { timeout: 10_000 });
      await Bun.sleep(400);
      await place(3000);
      await csr.navigate("/e2e/stay/growing/b", "push", { settleMs: 1_000 });
      expect(await place()).toBe(0);
      await set({ __e2eMs: { a: readMs } });
      expect((await seenOver([[0, null]], readMs + 1_500)).at(-1)).toBe("a: a");
      expect(await place()).toBe(3000);
    },
    60_000,
  );

  describe("a page that slides in and is longer only after it has landed", () => {
    const openLong = async () => {
      await csr.open(HOME);
      await csr.navigate("/e2e/stay/sliding/a", "push", { settleMs: 1_000 });
      await place(3000);
      expect(await place()).toBe(3000);
      await set({ __e2eGrowsMs: 900 });
      await csr.back({ settleMs: 1_000 });
    };
    const isLong = () =>
      [...document.querySelectorAll("#pageContainers > [data-page-type='current'] .akan-page-content")].some(
        (box) => box.scrollHeight > 4_000,
      );

    test("is where it was left once it is, opened again", async () => {
      await openLong();
      await csr.navigate("/e2e/stay/sliding/a", "push", { settleMs: 500 });
      expect(await place()).toBeLessThan(1_000);
      await csr.waitFor(isLong, { timeout: 10_000 });
      await Bun.sleep(100);
      expect(await place()).toBe(3000);
    }, 60_000);

    test("is so too where a Back draws it anew, from further on than the stack keeps a page", async () => {
      await csr.open(HOME);
      await csr.navigate("/e2e/stay/sliding/a", "push", { settleMs: 1_000 });
      await place(3000);
      const further = ["1", "2", "3", "4", "5"];
      for (const id of further) await csr.navigate(`/e2e/stay/still/${id}`, "push", { settleMs: 500 });
      await set({ __e2eGrowsMs: 900 });
      for (const _ of further) await csr.back({ settleMs: 500 });
      expect(await place()).toBeLessThan(1_000);
      await csr.waitFor(isLong, { timeout: 10_000 });
      await Bun.sleep(100);
      expect(await place()).toBe(3000);
    }, 60_000);

    test("stays where the visitor scrolled it meanwhile", async () => {
      await openLong();
      await csr.navigate("/e2e/stay/sliding/a", "push", { settleMs: 500 });
      await csr.scroll(-5_000);
      await csr.waitFor(isLong, { timeout: 10_000 });
      await Bun.sleep(100);
      expect(await place()).toBe(0);
    }, 60_000);

    test("stands there without a glide where the app's CSS has everything scroll smoothly", async () => {
      await openLong();
      await csr.evaluate(() => {
        const style = document.head.appendChild(document.createElement("style"));
        style.textContent = "* { scroll-behavior: smooth; }";
      });
      await set({ __e2eGrowsMs: 0 });
      const places = await placesOver("/e2e/stay/sliding/a", 1_500);
      expect(places.at(-1)).toBe("a at 3000");
      //? Short as it opens, it may stand at its end first. A glide passes through places in between.
      expect(places.filter((seen) => seen.startsWith("a at ")).length).toBeLessThanOrEqual(2);
    }, 60_000);
  });

  test("a room that writes its own address as it is gone back from takes no other's", async () => {
    const ends: string[] = [];
    for (let round = 0; round < 20; round += 1) {
      await csr.open("/e2e/stay/growing/a");
      await csr.waitForText(`${CURRENT} [data-e2e="item-id"]`, ["a"], { timeout: 10_000 });
      await set({ __e2eWritesMs: 15 });
      await csr.navigate("/e2e/stay/growing/b", "push", { settleMs: 300 });
      await set({ __e2eMs: { a: 60 + round }, __e2eWritesMs: 0 });
      //? The browser's own: a `back` of the app's calls off a write of the room it finds on its way, on any page.
      await csr.evaluate(() => history.back());
      await Bun.sleep(500);
      ends.push(`${await csr.currentPath()} ${await csr.text(`${CURRENT} [data-e2e="item-id"]`)}`);
    }
    expect(ends.filter((end) => !/growing\/a\b.* a$/.test(end))).toEqual([]);
  }, 180_000);

  test("goes on through a reload and a link", async () => {
    await csr.open("/e2e/stay/room/a");
    await csr.navigate(HOME);
    await csr.navigate("/e2e/stay/room/b", "push", { settleMs: 1_000 });
    await csr.reload();
    await csr.waitForText(`${CURRENT} [data-e2e="item-id"]`, ["b"], { timeout: 10_000 });
    await csr.back({ settleMs: 1_000 });
    await csr.back({ settleMs: 1_500 });
    expect(await csr.text(`${CURRENT} [data-e2e="item-id"]`)).toEqual(["a"]);
    await csr.evaluate(() =>
      (
        globalThis as unknown as { __AKAN_ROUTER__: { enterDeepLink: (href: string) => boolean } }
      ).__AKAN_ROUTER__.enterDeepLink("/e2e/stay/room/c"),
    );
    await csr.waitForText(`${CURRENT} [data-e2e="item-id"]`, ["c"], { timeout: 10_000 });
    expect((await csr.currentPath()).split("?")[0]).toBe("/en/e2e/stay/room/c");
    expect((await csr.containers()).filter(({ path }) => path.includes("stay/room")).length).toBe(1);
  }, 60_000);

  test("on the web it stays mounted from one room to the next", async () => {
    await csr.open("/e2e/stay/room/a", { csr: false });
    const mounted = await mountId();
    await csr.evaluate(() =>
      (globalThis as unknown as { __AKAN_ROUTER__: Router }).__AKAN_ROUTER__.push("/e2e/stay/room/b"),
    );
    await csr.waitForText('[data-e2e="item-id"]', ["b"], { timeout: 10_000 });
    expect(await mountId()).toBe(mounted as string);
  }, 60_000);
});
