import { describe, expect, test } from "bun:test";

import { PushSupport } from "./pushSupport";

const ready = {
  hasNotification: true,
  hasServiceWorker: true,
  hasPushManager: true,
  hasFirebaseConfig: true,
  isIos: false,
  isStandalone: false,
  permission: "default",
};

describe("PushSupport.blockOf", () => {
  test("a browser with everything and an undecided permission is not blocked", () => {
    expect(PushSupport.blockOf(ready)).toBeNull();
  });

  test("an iOS tab without Notification asks for the Home Screen, an installed app does not", () => {
    const tab = { ...ready, hasNotification: false, hasPushManager: false, isIos: true };
    expect(PushSupport.blockOf(tab)).toBe("needsHomeScreen");
    expect(PushSupport.blockOf({ ...tab, isStandalone: true })).toBe("unsupported");
  });

  test("a desktop browser without PushManager is unsupported", () => {
    expect(PushSupport.blockOf({ ...ready, hasPushManager: false })).toBe("unsupported");
    expect(PushSupport.blockOf({ ...ready, hasServiceWorker: false })).toBe("unsupported");
  });

  test("a build without the firebase web config is told apart from an unsupported browser", () => {
    expect(PushSupport.blockOf({ ...ready, hasFirebaseConfig: false })).toBe("notConfigured");
  });

  test("a denied permission blocks only once the browser can do push at all", () => {
    expect(PushSupport.blockOf({ ...ready, permission: "denied" })).toBe("denied");
    expect(PushSupport.blockOf({ ...ready, permission: "denied", hasFirebaseConfig: false })).toBe("notConfigured");
  });
});

describe("PushSupport.failureOfPermission", () => {
  test("maps the answer of the permission prompt", () => {
    expect(PushSupport.failureOfPermission("granted")).toBeNull();
    expect(PushSupport.failureOfPermission("denied")).toBe("denied");
    expect(PushSupport.failureOfPermission("default")).toBe("dismissed");
  });
});

describe("PushSupport.isIosDevice", () => {
  test("recognises an iPhone, and an iPad that reports itself as a Mac", () => {
    expect(PushSupport.isIosDevice("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)", "iPhone", 5)).toBe(true);
    expect(PushSupport.isIosDevice("Mozilla/5.0 (Macintosh; Intel Mac OS X)", "MacIntel", 5)).toBe(true);
    expect(PushSupport.isIosDevice("Mozilla/5.0 (Macintosh; Intel Mac OS X)", "MacIntel", 0)).toBe(false);
  });
});
