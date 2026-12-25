import { describe, expect, test } from "bun:test";

import { readsNotificationUrl } from "./readsNotificationUrl";

const origin = "https://office.example";

describe("readsNotificationUrl", () => {
  test("a screen reads a notification when its path ends in the notification's, whatever the locale and basePath", () => {
    expect(readsNotificationUrl("/ko/office/org/o1/chat/c1", "/org/o1/chat/c1", origin)).toBe(true);
    expect(readsNotificationUrl("/ko/office/org/o1/chat/c1?threadId=t1", "/org/o1/chat/c1", origin)).toBe(true);
  });

  test("another screen does not, nor one missing a query value the notification names", () => {
    expect(readsNotificationUrl("/ko/office/home", "/org/o1/chat/c1", origin)).toBe(false);
    expect(readsNotificationUrl("/ko/office/org/o1/chat/zc1", "/org/o1/chat/c1", origin)).toBe(false);
    expect(readsNotificationUrl("/ko/office/org/o1/chat/c1", "/org/o1/chat/c1?threadId=t1", origin)).toBe(false);
    expect(
      readsNotificationUrl("/ko/office/org/o1/project/p1/ticket", "/org/o1/project/p1/ticket?ticketId=k1", origin),
    ).toBe(false);
  });

  test("an old url wrapped in /signin?redirect= is read on the screen it redirects to", () => {
    const wrapped = `/signin?${new URLSearchParams({ redirect: "/org/o1/meet/e1?at=2027-03-03T05:00:00.000Z" })}`;
    expect(readsNotificationUrl("/ko/office/org/o1/meet/e1?at=2027-03-03T05:00:00.000Z", wrapped, origin)).toBe(true);
    expect(readsNotificationUrl("/ko/office/org/o1/meet/e1", wrapped, origin)).toBe(false);
    expect(readsNotificationUrl(`/ko/office${wrapped}`, wrapped, origin)).toBe(false);
  });
});
