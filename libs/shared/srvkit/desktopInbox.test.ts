import { describe, expect, test } from "bun:test";
import { createOpaqueToken, hashToken } from "@libs/util/srvkit";
import { type Dayjs, dayjs } from "akanjs/base";
import type { CacheDatabase } from "akanjs/document";

import type * as cnst from "../lib/cnst";
import { DesktopInbox } from "./desktopInbox";

const inboxOnMap = () => {
  const rows = new Map<string, { value: unknown; expireAt: Dayjs }>();
  const cache = {
    hset: async (_topic: string, key: string, field: string, value: unknown, { expireAt }: { expireAt: Dayjs }) =>
      void rows.set(`${key}/${field}`, { value, expireAt }),
    hentries: async (_topic: string, key: string) =>
      [...rows].filter(([name]) => name.startsWith(`${key}/`)).map(([name, { value }]) => [name, value]),
    hdelete: async (_topic: string, key: string, field: string) => void rows.delete(`${key}/${field}`),
  } as unknown as CacheDatabase;
  return { rows, inbox: new DesktopInbox(cache) };
};

const messageOf = (idx: number, rest: Partial<cnst.DesktopMessage> = {}) =>
  ({ messageId: `id-${String(idx).padStart(3, "0")}`, title: `t${idx}`, ...rest }) as cnst.DesktopMessage;

describe("DesktopInbox", () => {
  test("opens for the device's key alone, not for the stored token or a hash of it", () => {
    const deviceKey = createOpaqueToken(32);
    const token = hashToken(deviceKey);
    expect(deviceKey).toHaveLength(43);
    expect(DesktopInbox.opens(deviceKey, token)).toBe(true);
    for (const wrong of [token, hashToken(token), createOpaqueToken(32), `${deviceKey}=`, deviceKey.slice(1), "", null])
      expect(DesktopInbox.opens(wrong, token)).toBe(false);
    for (const wrong of [deviceKey, token.toUpperCase(), token.slice(1), ""])
      expect(DesktopInbox.opens(deviceKey, wrong)).toBe(false);
  });

  test("keeps a message an hour, or until it expires where that is sooner", async () => {
    const { rows, inbox } = inboxOnMap();
    const now = dayjs();
    await inbox.add("u1", "t1", messageOf(1));
    await inbox.add("u1", "t1", messageOf(2), now.add(5, "minute").toDate());
    await inbox.add("u1", "t1", messageOf(3), now.add(3, "day").toDate());
    const minutes = [...rows.values()].map(({ expireAt }) => Math.round(expireAt.diff(now, "minute", true)));
    expect(minutes).toEqual([60, 5, 60]);
  });

  test("keeps the newest of each tag and the newest twenty, oldest first", async () => {
    const { rows, inbox } = inboxOnMap();
    for (let idx = 0; idx < 30; idx += 1) await inbox.add("u1", "t1", messageOf(idx, idx % 2 ? {} : { tag: "chat" }));
    const waiting = await inbox.list("u1", "t1");
    expect(waiting.map(({ title }) => title)).toEqual([
      ...Array.from({ length: 14 }, (_, idx) => `t${idx * 2 + 1}`),
      "t28",
      "t29",
    ]);
    for (let idx = 30; idx < 60; idx += 1) await inbox.add("u1", "t1", messageOf(idx));
    expect((await inbox.list("u1", "t1")).map(({ title }) => title)).toEqual(
      Array.from({ length: 20 }, (_, idx) => `t${idx + 40}`),
    );
    expect(rows.size).toBe(20);
  });

  test("keeps one number for the badge beside the messages", async () => {
    const { inbox } = inboxOnMap();
    await inbox.add("u1", "t1", messageOf(1, { badge: 3 }));
    await inbox.add("u1", "t1", messageOf(2, { title: undefined, badge: 2 }));
    await inbox.add("u1", "t1", messageOf(3, { title: undefined, badge: 0 }));
    expect((await inbox.list("u1", "t1")).map(({ badge }) => badge)).toEqual([3, 0]);
  });
});
