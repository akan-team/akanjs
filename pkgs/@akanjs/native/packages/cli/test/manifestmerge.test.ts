import { describe, expect, test } from "bun:test";
import { withLogSink } from "../src/lib/log.ts";
import { mergeLibraryManifests, withoutRemovals } from "../src/lib/manifestmerge.ts";
import { parseXml, serializeXml } from "../src/lib/xml.ts";

// akanjs readiness O8: the parts of Gradle's manifest merger the pinned AARs need.

const lib = (application: string, top = "") => `<?xml version="1.0" encoding="utf-8"?>
<!-- a comment -->
<manifest xmlns:android="http://schemas.android.com/apk/res/android" xmlns:tools="http://schemas.android.com/tools" package="com.example.lib">
  <uses-sdk android:minSdkVersion="21" />
  ${top}
  <application>
${application}
  </application>
</manifest>`;

describe("XML", () => {
  test("parses and writes elements and attributes (entities decoded, comments dropped)", () => {
    const root = parseXml(`<?xml version="1.0"?><!-- x --><a b="1 &amp; 2"><c d='x'/><e></e></a>`);
    expect(root).toEqual({
      name: "a",
      attrs: [["b", "1 & 2"]],
      children: [
        { name: "c", attrs: [["d", "x"]], children: [] },
        { name: "e", attrs: [], children: [] },
      ],
    });
    expect(serializeXml(root)).toBe(`<a b="1 &amp; 2">\n    <c d="x" />\n    <e />\n</a>`);
    expect(() => parseXml("<a><b></a>")).toThrow(/does not close/);
    expect(parseXml(`<a><!-- <b> --><c/></a>`).children.map((c) => c.name)).toEqual(["c"]);
  });
});

describe("library manifest merge", () => {
  const discovery = (registrar: string) => `
    <service android:name="com.google.firebase.components.ComponentDiscoveryService" android:exported="false" android:directBootAware="true">
      <meta-data android:name="com.google.firebase.components:${registrar}" android:value="com.google.firebase.components.ComponentRegistrar" />
    </service>`;

  test("one ComponentDiscoveryService with every registrar; placeholders replaced; tools: dropped", () => {
    const merged = mergeLibraryManifests(
      [
        {
          from: "firebase-common",
          xml: lib(
            `${discovery("com.google.firebase.FirebaseCommonKtxRegistrar")}
    <provider android:name="com.google.firebase.provider.FirebaseInitProvider" android:authorities="\${applicationId}.firebaseinitprovider" android:exported="false" android:initOrder="100" tools:targetApi="n" />`,
            `<uses-permission android:name="android.permission.INTERNET" />`,
          ),
        },
        {
          from: "firebase-messaging",
          xml: lib(
            discovery("com.google.firebase.messaging.FirebaseMessagingRegistrar") +
              discovery("com.google.firebase.FirebaseCommonKtxRegistrar"),
            `<uses-permission android:name="android.permission.INTERNET" /><uses-permission android:name="android.permission.WAKE_LOCK" />`,
          ),
        },
      ],
      { applicationId: "com.akanjs.x.debug" },
    );
    expect(merged.permissions).toEqual(["android.permission.INTERNET", "android.permission.WAKE_LOCK"]);
    const services = merged.applicationXml.filter((x) => x.includes("ComponentDiscoveryService"));
    expect(services).toHaveLength(1);
    expect(services[0]!.match(/<meta-data/g)).toHaveLength(2);
    const provider = merged.applicationXml.find((x) => x.includes("FirebaseInitProvider"))!;
    expect(provider).toContain('android:authorities="com.akanjs.x.debug.firebaseinitprovider"');
    expect(provider).not.toContain("tools:");
    expect(merged.components).toEqual([
      "com.google.firebase.components.ComponentDiscoveryService",
      "com.google.firebase.provider.FirebaseInitProvider",
    ]);
  });

  test("queries in one element, permission definitions once, application meta-data once, appComponentFactory kept", () => {
    const merged = mergeLibraryManifests(
      [
        {
          from: "billing",
          xml: lib(
            `    <meta-data android:name="com.google.android.play.billingclient.version" android:value="9.1.0" />`,
            `<queries><intent><action android:name="com.android.vending.billing.InAppBillingService.BIND" /></intent></queries>`,
          ),
        },
        {
          from: "androidx.core",
          xml: lib(
            `    <meta-data android:name="com.google.android.play.billingclient.version" android:value="9.1.0" />`,
            `<permission android:name="\${applicationId}.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION" android:protectionLevel="signature" /><uses-permission android:name="\${applicationId}.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION" /><queries><intent><action android:name="com.android.vending.billing.InAppBillingService.BIND" /></intent></queries>`,
          ).replace(
            "<application>",
            '<application android:appComponentFactory="androidx.core.app.CoreComponentFactory" android:allowBackup="true">',
          ),
        },
      ],
      { applicationId: "com.akanjs.x" },
    );
    expect(merged.permissions).toEqual(["com.akanjs.x.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION"]);
    expect(merged.manifestXml.filter((x) => x.startsWith("<queries")).length).toBe(1);
    expect(merged.manifestXml.find((x) => x.startsWith("<queries"))!.match(/<intent>/g)).toHaveLength(1);
    expect(
      merged.manifestXml.some((x) =>
        x.includes('android:name="com.akanjs.x.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION"'),
      ),
    ).toBe(true);
    expect(merged.applicationXml.filter((x) => x.includes("billingclient.version"))).toHaveLength(1);
    expect(merged.applicationAttrs).toEqual([
      ["android:appComponentFactory", "androidx.core.app.CoreComponentFactory"],
    ]);
  });

  const merge = (tops: string[], app: { permissions?: string[]; xml?: string[]; removed?: Set<string> } = {}) =>
    mergeLibraryManifests(
      tops.map((top, i) => ({ from: `lib${i}`, xml: lib("", top) })),
      { applicationId: "com.akanjs.x", ...app },
    );

  test("a short class name gets the package of its library", () => {
    const { applicationXml, components } = mergeLibraryManifests(
      [
        {
          from: "login",
          xml: lib(`<activity android:name=".LoginActivity" android:parentActivityName="Start" />
    <activity-alias android:name="Alias" android:targetActivity=".LoginActivity" /><service android:name="org.other.Service" />`),
        },
      ],
      { applicationId: "com.akanjs.x" },
    );
    expect(components).toEqual(["com.example.lib.LoginActivity", "com.example.lib.Alias", "org.other.Service"]);
    expect(applicationXml.join()).toContain('android:parentActivityName="com.example.lib.Start"');
    expect(applicationXml.join()).toContain('android:targetActivity="com.example.lib.LoginActivity"');
  });

  test("a permission keeps its limit while every library that asks for it has one, and the wider one counts", () => {
    const limited = (sdk: number) =>
      `<uses-permission android:name="android.permission.BLUETOOTH" android:maxSdkVersion="${sdk}" />`;
    const one = merge([limited(30), limited(32)]);
    expect(one.permissions).toEqual([]);
    expect(one.manifestXml).toEqual([limited(32)]);
    const both = merge([limited(30), `<uses-permission-sdk-23 android:name="android.permission.BLUETOOTH" />`]);
    expect(both.permissions).toEqual(["android.permission.BLUETOOTH"]);
    expect(both.manifestXml).toEqual([]);
    expect(merge([limited(30)], { permissions: ["android.permission.BLUETOOTH"] }).manifestXml).toEqual([]);
    expect(merge([limited(30)], { xml: [limited(31)] })).toMatchObject({ permissions: [], manifestXml: [] });
  });

  test("a feature is required when one library requires it, and the app's own word on it stays", () => {
    const camera = (required: string) =>
      `<uses-feature android:name="android.hardware.camera" android:required="${required}" />`;
    expect(merge([camera("false"), camera("false")]).manifestXml).toEqual([camera("false")]);
    expect(merge([camera("false"), camera("true")]).manifestXml).toEqual([
      `<uses-feature android:name="android.hardware.camera" />`,
    ]);
    expect(merge([camera("true")], { xml: [camera("false")] }).manifestXml).toEqual([]);
    const gl = (version: string) => `<uses-feature android:glEsVersion="${version}" />`;
    expect(merge([gl("0x00030000"), gl("0x00020000")]).manifestXml).toEqual([gl("0x00030000")]);
  });

  test("the app takes out what a library brings", () => {
    const adId = `<uses-permission android:name="com.google.android.gms.permission.AD_ID"`;
    const { kept, removed } = withoutRemovals("native.android.application", [
      `${adId} tools:node="remove" />`,
      `<queries><package android:name="com.example" /></queries>`,
      `<provider android:name="com.example.lib.Init" tools:node="remove" /><property android:name="p" android:value="1" />`,
    ]);
    expect(kept.map((xml) => xml.replace(/>\s+</g, "><"))).toEqual([
      `<queries><package android:name="com.example" /></queries>`,
      `<property android:name="p" android:value="1" />`,
    ]);
    const merged = mergeLibraryManifests(
      [{ from: "ads", xml: lib(`<provider android:name=".Init" /><provider android:name=".Other" />`, `${adId} />`) }],
      { applicationId: "com.akanjs.x", removed },
    );
    expect(merged.permissions).toEqual([]);
    expect(merged.components).toEqual(["com.example.lib.Other"]);
    expect([...merged.removed]).toEqual([...removed]);
  });

  const inApplication = (manifests: string[], applicationXml: string[] = [], removed = new Set<string>()) =>
    mergeLibraryManifests(
      manifests.map((xml, i) => ({ from: `lib${i}`, xml: lib(xml) })),
      { applicationId: "com.akanjs.x", applicationXml, removed },
    ).applicationXml;
  const login = `<activity android:name="com.kakao.sdk.auth.AuthCodeHandlerActivity" android:exported="false" android:launchMode="singleTask" />`;

  test("a component the app declares too is written once, with the app's values and what the library adds", () => {
    const own = `<activity android:name="com.kakao.sdk.auth.AuthCodeHandlerActivity" android:exported="true"><intent-filter><data android:scheme="kakao1" /></intent-filter></activity>`;
    const other = `<!-- kept --><service android:name=".Sync"/>`;
    expect(inApplication([login, `<service android:name="com.akanjs.x.Talk" />`], [own, other])).toEqual([
      `<activity android:name="com.kakao.sdk.auth.AuthCodeHandlerActivity" android:exported="true" android:launchMode="singleTask">
            <intent-filter>
                <data android:scheme="kakao1" />
            </intent-filter>
        </activity>`,
      other,
      `<service android:name="com.akanjs.x.Talk" />`,
    ]);
    const sync = `<service android:name="com.akanjs.x.Sync"><meta-data android:name="k" android:value="1" /></service>`;
    for (const name of [".Sync", "Sync", `\${applicationId}.Sync`])
      expect(
        inApplication([sync], [`<service android:name="${name}" />`])
          .join("")
          .match(/<service/g),
      ).toHaveLength(1);
  });

  test("the app's own meta-data stays, and tools:node=replace leaves the library's component out", () => {
    const id = (value: string) => `<meta-data android:name="com.example.ID" android:value="${value}" />`;
    expect(inApplication([id("library")], [id("app")])).toEqual([id("app")]);
    const { kept, removed } = withoutRemovals("native.android.application", [
      `<activity android:name="com.kakao.sdk.auth.AuthCodeHandlerActivity" android:exported="true" tools:node="replace" />`,
    ]);
    expect(inApplication([login], kept, removed)).toEqual([
      `<activity android:name="com.kakao.sdk.auth.AuthCodeHandlerActivity" android:exported="true" />`,
    ]);
  });

  test("two libraries that differ on one component stop with both names, until the app decides", () => {
    const service = (exported: string) => `<service android:name="a.B" android:exported="${exported}" />`;
    const differ = [service("true"), service("false")];
    expect(() => inApplication(differ)).toThrow(
      /lib0 and lib1 differ on service a\.B: android:exported is "true" and "false"/,
    );
    expect(() => inApplication(differ, [`<service android:name="a.B" />`])).toThrow(/native\.android\.application/);
    expect(inApplication(differ, [service("false")])).toEqual([service("false")]);
    const version = (value: string) => `<meta-data android:name="v" android:value="${value}" />`;
    expect(() => inApplication([version("1"), version("2")])).toThrow(/lib0 and lib1 differ on meta-data v/);
    expect(inApplication([version("1"), version("2")], [version("3")])).toEqual([version("3")]);
    expect(inApplication([service("true"), `<service android:exported="true" android:name="a.B" />`])).toHaveLength(1);
  });

  test("one element of the app may run over several entries, and one that does not close is named", () => {
    const lines = [`<receiver android:name="a.B">`, `<meta-data android:name="k" android:value="1" />`, `</receiver>`];
    const setting = "native.android.application";
    const { kept } = withoutRemovals(setting, lines);
    expect(inApplication([], kept)).toEqual([lines.join("\n")]);
    expect(inApplication([login], kept)).toEqual([lines.join("\n"), login]);
    const replaced = withoutRemovals(setting, [
      `<receiver android:name="a.B" tools:node="replace">`,
      ...lines.slice(1),
    ]);
    expect([...replaced.removed]).toEqual(["receiver a.B"]);
    const open = lines.slice(0, 2);
    expect(inApplication([], open)).toEqual(open);
    expect(() => inApplication([login], open)).toThrow(/^native\.android\.application or a plugin's .*receiver/);
    expect(() => withoutRemovals(setting, [`<receiver tools:node="remove">`])).toThrow(
      /^native\.android\.application: /,
    );
  });

  test("what a library takes out itself is not brought, and other tools: attributes do not stop a build", () => {
    expect(
      inApplication([
        `<service android:name="a.B" tools:node="remove" /><service android:name="a.C"><meta-data android:name="k" tools:node="remove" /></service>`,
      ]),
    ).toEqual([`<service android:name="a.C" />`]);
    const warned: string[] = [];
    const kept = (xml: string) =>
      withLogSink(
        ({ message }) => warned.push(message),
        () => withoutRemovals("native.android.application", [xml]).kept,
      );
    expect(
      kept(`<activity android:name="a.B" tools:ignore="X" tools:replace="android:exported" tools:node="merge" />`),
    ).toEqual([`<activity android:name="a.B" />`]);
    expect(warned).toEqual([]);
    expect(kept(`<provider android:name="a.B"><meta-data android:name="c" tools:node="remove" /></provider>`)).toEqual([
      `<provider android:name="a.B" />`,
    ]);
    expect(warned.join()).toContain('tools:node="remove" on meta-data c takes nothing out of a library');
  });
});
