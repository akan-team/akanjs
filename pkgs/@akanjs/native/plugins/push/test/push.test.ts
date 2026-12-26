import { afterEach, describe, expect, test } from "bun:test";
import { googleServicesXml } from "../../../packages/cli/src/lib/googleservices.ts";
import { isAkanNativeError } from "../../../packages/core/src/index.ts";
import { installMockHost, type MockHost } from "../../../packages/core/src/testing.ts";
import manifest from "../native-plugin.json";
import { push, type PushAction, type PushButtons, type PushToken } from "../src/index.ts";

// akanjs readiness O6-2.

let host: MockHost | null = null;
afterEach(() => {
  host?.uninstall();
  host = null;
});
const tick = () => new Promise((r) => setTimeout(r, 0));

describe("push", () => {
  test("the web, and a desktop app built without push, have none: every method is UNSUPPORTED", async () => {
    host = installMockHost({ platform: "web" });
    for (const call of [() => push.register(), () => push.checkPermission(), () => push.unregister()]) {
      expect(isAkanNativeError(await call().catch((e) => e), "UNSUPPORTED")).toBe(true);
    }
  });

  test("native: register resolves the provider's token, events reach listeners", async () => {
    const token: PushToken = { token: "a1b2", provider: "apns", platform: "ios" };
    host = installMockHost({
      platform: "ios",
      plugins: {
        push: {
          methods: { register: () => token, checkPermission: () => ({ display: "granted" }) },
          events: ["token", "received", "action"],
        },
      },
    });
    expect(await push.register()).toEqual(token);
    expect(await push.checkPermission()).toEqual({ display: "granted" });
    const actions: PushAction[] = [];
    const stop = push.listen("action", (a) => actions.push(a));
    await tick();
    const tap: PushAction = { actionId: "tap", message: { id: "m1", title: "Hi", data: { route: "/inbox" } } };
    host.emit("push", "action", tap);
    expect(actions).toEqual([tap]);
    stop();
  });

  test("register: the buttons go in the page's language, and a call without any names none", async () => {
    const asked: unknown[] = [];
    const token: PushToken = { token: "a1b2", provider: "fcm", platform: "android", draws: ["buttons:chat"] };
    const register = (args: unknown) => {
      asked.push(args);
      return token;
    };
    host = installMockHost({ platform: "android", plugins: { push: { methods: { register }, events: ["action"] } } });
    const buttons = {
      chat: [
        { id: "reply", title: { en: "Reply", ko: "답장" }, input: true },
        { id: "mute", title: { en: "Mute" } },
        { id: "open", title: "Open", opens: true, locked: true },
      ],
    } satisfies PushButtons;
    const answers = { url: "https://app.example/api/notification/answerPush", notSent: "Not sent" };
    const set = (reply: string) => ({
      buttons: [
        {
          name: "chat",
          buttons: [
            { id: "reply", title: reply, input: true },
            { id: "mute", title: "Mute" },
            { id: "open", title: "Open", opens: true, locked: true },
          ],
        },
      ],
    });
    const page = globalThis as { document?: unknown };
    const original = page.document;
    try {
      for (const lang of ["ko", "ko-KR", "fr"]) {
        page.document = { documentElement: { lang } };
        expect(await push.register({ buttons })).toEqual(token);
      }
      await push.register({ buttons, answers });
      expect(asked.pop()).toEqual({ ...set("Reply"), answers });
    } finally {
      page.document = original;
    }
    expect(asked).toEqual([set("답장"), set("답장"), set("Reply")]);
    await push.register();
    await push.register({ answers });
    expect(asked.slice(-2)).toEqual([undefined, undefined]);
  });

  test("the manifest: APNs entitlement and background mode on iOS, the FCM module and its service on Android", () => {
    expect(manifest.ios.entitlements).toEqual({ "aps-environment": "development" });
    expect(manifest.ios.infoPlist.UIBackgroundModes).toEqual(["remote-notification"]);
    //? core 1.10.0 is pinned beside FCM: play-services-basement calls PendingIntentCompat, which core 1.9.0 lacks.
    expect(manifest.android.maven).toEqual([
      "com.google.firebase:firebase-messaging:25.1.3",
      "androidx.core:core:1.10.0",
    ]);
    expect(manifest.android.applicationXml).toContain("com.google.firebase.MESSAGING_EVENT");
    expect(manifest.android.applicationXml).toContain('"com.akanjs.plugins.push.PushPictureJob"');
    const own = (name: string) => `"com.akanjs.plugins.push.${name}" android:exported="false"`;
    for (const name of ["PushAnswerJob", "PushAnswerReceiver"])
      expect(manifest.android.applicationXml).toContain(own(name));
  });
});

describe("google-services.json", () => {
  const json = JSON.stringify({
    project_info: {
      project_number: "1234567890",
      project_id: "akan-native-probe",
      storage_bucket: "akan-native-probe.appspot.com",
    },
    client: [
      {
        client_info: {
          mobilesdk_app_id: "1:1234567890:android:abc",
          android_client_info: { package_name: "com.akanjs.sample" },
        },
        api_key: [{ current_key: "AIza-key" }],
        oauth_client: [{ client_id: "web-client.apps.googleusercontent.com", client_type: 3 }],
      },
    ],
  });

  test("the strings Firebase reads, for the app's package (a debug suffix falls back to the base id)", () => {
    const xml = googleServicesXml(json, "com.akanjs.sample.debug", "com.akanjs.sample");
    expect(xml).toContain('<string name="google_app_id" translatable="false">1:1234567890:android:abc</string>');
    expect(xml).toContain('<string name="gcm_defaultSenderId" translatable="false">1234567890</string>');
    expect(xml).toContain('<string name="google_api_key" translatable="false">AIza-key</string>');
    expect(xml).toContain('<string name="project_id" translatable="false">akan-native-probe</string>');
    expect(xml).toContain(
      '<string name="default_web_client_id" translatable="false">web-client.apps.googleusercontent.com</string>',
    );
    expect(xml).not.toContain("firebase_database_url");
  });

  test("values are escaped for an Android string resource: backslash first, then quotes and markup", () => {
    const odd = JSON.parse(json);
    odd.project_info.project_id = `a\\n"b"'c'<d>&`;
    expect(googleServicesXml(JSON.stringify(odd), "com.akanjs.sample")).toContain(
      `<string name="project_id" translatable="false">a\\\\n\\"b\\"\\'c\\'&lt;d&gt;&amp;</string>`,
    );
  });

  test("an app the file does not have is an error naming what it has", () => {
    expect(() => googleServicesXml(json, "com.other.app")).toThrow(
      /has no Android app com.other.app \(it has com.akanjs.sample\)/,
    );
    expect(() => googleServicesXml("{", "x")).toThrow(/not JSON/);
  });
});
