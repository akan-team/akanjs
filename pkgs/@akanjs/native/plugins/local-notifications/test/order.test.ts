// What the page asks for last is what counts, however long a picture takes to be read and a host to schedule.
import { afterEach, beforeEach, describe, expect, setSystemTime, spyOn, test } from "bun:test";
import { until } from "../../../../../akanjs/test/until.ts";
import { AkanNativeError } from "../../../packages/core/src/index.ts";
import { installMockHost, type MockHost } from "../../../packages/core/src/testing.ts";
import { localNotifications as ln, type NotificationRequest } from "../src/index.ts";

interface Item {
  id: number;
  title: string;
  at: number;
  every?: string;
  imageUrl?: string;
}

const HOUR = 3_600_000;
const pending = new Map<number, Item>();
const shown: Item[] = [];
let mock: MockHost;
/** iOS and the desktops ask the system for the permission before they schedule, and cancel at once. */
let hostTakesMs = 0;
let isDenied = false;
const undo: (() => void)[] = [];
const warnings: string[] = [];

beforeEach(() => {
  pending.clear();
  shown.length = 0;
  warnings.length = 0;
  hostTakesMs = 3;
  isDenied = false;
  mock = installMockHost({
    platform: "ios",
    plugins: {
      "local-notifications": {
        methods: {
          async schedule({ notifications }: { notifications: Item[] }) {
            await Bun.sleep(hostTakesMs);
            if (isDenied) throw new AkanNativeError("PERMISSION_DENIED", "notification permission is not granted");
            for (const item of notifications) {
              pending.delete(item.id);
              if (item.at <= Date.now()) shown.push(item);
              else pending.set(item.id, item);
            }
            return { ids: notifications.map(({ id }) => id) };
          },
          cancel: ({ ids }: { ids: number[] }) => {
            for (const id of ids) pending.delete(id);
          },
          getPending: () => ({ notifications: [...pending.values()] }),
          getDelivered: () => ({ notifications: shown.map((item) => ({ ...item })) }),
          removeDelivered: ({ ids }: { ids: number[] }) => {
            shown.splice(0, shown.length, ...shown.filter(({ id }) => !ids.includes(id)));
          },
          removeAllDelivered: () => {
            shown.length = 0;
          },
        },
        events: [],
      },
    },
  });
  const g = globalThis as Record<string, unknown>;
  const before = { createImageBitmap: g.createImageBitmap, document: g.document };
  g.createImageBitmap = async (file: Blob) => ({ width: 1, height: 1, close: () => {}, text: await file.text() });
  g.document = {
    createElement: () => {
      let drawn = "";
      return {
        getContext: () => ({ drawImage: (picture: { text: string }) => (drawn = picture.text), fillRect: () => {} }),
        toDataURL: () => `data:image/png;base64,${btoa(drawn)}`,
      };
    },
  };
  const warn = spyOn(console, "warn").mockImplementation((line: string, reason: unknown) => {
    warnings.push(`${line}: ${reason instanceof Error ? reason.message : reason}`);
  });
  undo.push(
    () => Object.assign(g, before),
    () => warn.mockRestore(),
    () => mock.uninstall(),
  );
});
afterEach(() => {
  setSystemTime();
  for (const back of undo.splice(0)) back();
});

const drawnOf = (text: string) => `data:image/png;base64,${btoa(text)}`;

/** Pictures that arrive when the test says so. */
function slowPictures() {
  const answers = new Map<string, (response: Response) => void>();
  const asked: string[] = [];
  const fetching = spyOn(globalThis, "fetch").mockImplementation(((url: string) => {
    asked.push(url);
    return new Promise<Response>((resolve) => answers.set(url, resolve));
  }) as unknown as typeof fetch);
  undo.push(() => fetching.mockRestore());
  return {
    asked,
    async arrives(url: string) {
      const answer = await until(() => answers.get(url), 10_000, 1);
      answer(new Response(url, { headers: { "content-type": "image/png" } }));
    },
  };
}
const schedule = (...notifications: (Partial<NotificationRequest> & { id: number })[]) =>
  ln.schedule({ notifications: notifications.map((one) => ({ title: "T", ...one })) });
const later = (id: number, extra: Partial<NotificationRequest> = {}) => ({ id, at: Date.now() + HOUR, ...extra });
const waiting = () => [...pending.values()].map(({ id, title, imageUrl }) => ({ id, title, imageUrl }));

describe("while a picture is read", () => {
  test("a reminder that is cancelled does not come after all", async () => {
    const pictures = slowPictures();
    const scheduled = schedule(later(1, { imageUrl: "/slow.png" }));
    await ln.cancel({ ids: [1] });
    await pictures.arrives("/slow.png");
    expect(await scheduled).toEqual({ ids: [1] });
    expect([waiting(), shown]).toEqual([[], []]);
  });

  test("one for right now that is cancelled or cleared does not come after all", async () => {
    const pictures = slowPictures();
    for (const [i, takeBack] of [
      () => ln.cancel({ ids: [1] }),
      () => ln.removeDelivered({ ids: [1] }),
      () => ln.removeAllDelivered(),
    ].entries()) {
      const scheduled = schedule({ id: 1, imageUrl: `/${i}.png` });
      await takeBack();
      await pictures.arrives(`/${i}.png`);
      expect(await scheduled).toEqual({ ids: [1] });
      expect([waiting(), shown]).toEqual([[], []]);
    }
  });

  test("the newer of two under one id stays", async () => {
    const pictures = slowPictures();
    const older = schedule(later(1, { title: "Older", imageUrl: "/slow.png" }));
    const newer = schedule(later(1, { title: "Newer" }));
    await newer;
    await pictures.arrives("/slow.png");
    await older;
    expect(waiting()).toEqual([{ id: 1, title: "Newer", imageUrl: undefined }]);
  });

  test("one of a call is cancelled, and the other comes with its picture", async () => {
    const pictures = slowPictures();
    const scheduled = schedule(later(1, { imageUrl: "/1.png" }), later(2, { imageUrl: "/2.png" }));
    await ln.cancel({ ids: [1] });
    await pictures.arrives("/1.png");
    await pictures.arrives("/2.png");
    expect(await scheduled).toEqual({ ids: [1, 2] });
    expect(waiting()).toEqual([{ id: 2, title: "T", imageUrl: drawnOf("/2.png") }]);
  });

  test("one cancelled and scheduled anew is the new one, with the new picture", async () => {
    const pictures = slowPictures();
    const older = schedule(later(1, { title: "Older", imageUrl: "/older.png" }));
    await ln.cancel({ ids: [1] });
    const newer = schedule(later(1, { title: "Newer", imageUrl: "/newer.png" }));
    await pictures.arrives("/newer.png");
    await newer;
    await pictures.arrives("/older.png");
    await older;
    expect(waiting()).toEqual([{ id: 1, title: "Newer", imageUrl: drawnOf("/newer.png") }]);
  });

  test("a reminder waits already, for getPending too, and so do the others of its call", async () => {
    const pictures = slowPictures();
    const scheduled = schedule(later(1, { imageUrl: "/slow.png" }), later(2), later(3, { imageUrl: "/quick.png" }));
    expect((await ln.getPending()).notifications.map(({ id }) => id)).toEqual([1, 2, 3]);
    await pictures.arrives("/quick.png");
    await until(() => pending.get(3)?.imageUrl, 10_000, 1);
    expect(waiting()).toEqual([
      { id: 1, title: "T", imageUrl: undefined },
      { id: 2, title: "T", imageUrl: undefined },
      { id: 3, title: "T", imageUrl: drawnOf("/quick.png") },
    ]);
    await pictures.arrives("/slow.png");
    await scheduled;
    expect(pending.get(1)?.imageUrl).toBe(drawnOf("/slow.png"));
    expect(warnings).toEqual([]);
  });

  test("a reminder another window cancelled is not brought back", async () => {
    const pictures = slowPictures();
    const scheduled = schedule(later(1, { imageUrl: "/slow.png" }));
    await ln.getPending();
    pending.delete(1);
    await pictures.arrives("/slow.png");
    await scheduled;
    expect(waiting()).toEqual([]);
  });

  test("a reminder whose time comes first is shown once, without it", async () => {
    const pictures = slowPictures();
    const at = Date.now() + HOUR;
    const scheduled = schedule({ id: 1, at, imageUrl: "/slow.png" });
    await ln.getPending();
    setSystemTime(new Date(at + 5_000));
    await pictures.arrives("/slow.png");
    await scheduled;
    expect([pending.get(1)?.imageUrl, shown]).toEqual([undefined, []]);
    expect(warnings).toEqual([
      "[akan-native] local-notifications: 1 is shown without its picture: its time came first",
    ]);
  });

  test("a repeating one whose first time came goes on from its next", async () => {
    const pictures = slowPictures();
    const at = Date.now() + 10_000;
    const scheduled = schedule({ id: 1, at, every: "hour", imageUrl: "/slow.png" });
    await ln.getPending();
    setSystemTime(new Date(at + 5_000));
    await pictures.arrives("/slow.png");
    await scheduled;
    expect(pending.get(1)).toMatchObject({ at: at + HOUR, every: "hour", imageUrl: drawnOf("/slow.png") });
  });
});

test("a repeating one keeps its time when the picture comes right after a delivery", async () => {
  const pictures = slowPictures();
  const at = Date.now() + 10_000;
  const scheduled = schedule({ id: 1, at, every: "minute", imageUrl: "/slow.png" });
  await ln.getPending();
  const clock = Date.now;
  const ahead = at + 1_950 - clock();
  const now = spyOn(Date, "now").mockImplementation(() => clock() + ahead);
  undo.push(() => now.mockRestore());
  await pictures.arrives("/slow.png");
  await scheduled;
  expect(pending.get(1)).toMatchObject({ at: at + 60_000, imageUrl: drawnOf("/slow.png") });
});

test("without the permission no picture is read", async () => {
  const pictures = slowPictures();
  isDenied = true;
  await expect(schedule(later(1, { imageUrl: "/a.png" }), later(2))).rejects.toMatchObject({
    code: "PERMISSION_DENIED",
  });
  expect(pictures.asked).toEqual([]);
});

test("a host that is slow to schedule takes the calls in their order", async () => {
  const [first, , second] = [
    schedule(later(1, { title: "First" }), later(2)),
    ln.cancel({ ids: [1] }),
    schedule(later(1, { title: "Second" })),
    ln.cancel({ ids: [2] }),
  ];
  expect((await ln.getPending()).notifications.map(({ id, title }) => [id, title])).toEqual([[1, "Second"]]);
  expect(await Promise.all([first, second])).toEqual([{ ids: [1, 2] }, { ids: [1] }]);
  const shownNow = schedule({ id: 3 });
  expect((await ln.getDelivered()).notifications.map(({ id }) => id)).toEqual([3]);
  await shownNow;
});

test("a call the host refuses holds back none after it", async () => {
  isDenied = true;
  const refused = schedule(later(1)).catch((error: AkanNativeError) => error.code);
  const cancelled = ln.cancel({ ids: [1] });
  expect(await refused).toBe("PERMISSION_DENIED");
  await cancelled;
  isDenied = false;
  await schedule(later(1));
  expect(waiting()).toHaveLength(1);
});
