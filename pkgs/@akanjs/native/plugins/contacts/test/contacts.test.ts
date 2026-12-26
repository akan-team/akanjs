import { afterEach, describe, expect, test } from "bun:test";
import { sandboxEntitlements } from "../../../packages/cli/src/lib/macossandbox.ts";
import { appEntitlements } from "../../../packages/cli/src/lib/macossigning.ts";
import { pluginDecls } from "../../../packages/cli/src/lib/native-plugins.ts";
import { macosInfoPlistEntries } from "../../../packages/cli/src/platforms/macos.ts";
import { isAkanNativeError } from "../../../packages/core/src/index.ts";
import { installMockHost, type MockHost } from "../../../packages/core/src/testing.ts";
import { fakeHost } from "../../menu/test/fake-host.ts";
import manifest from "../native-plugin.json";
import desktop from "../src/desktop.ts";
import { type Contact, type ContactEmail, contacts, type GetContactsOptions } from "../src/index.ts";

let host: MockHost | null = null;
afterEach(() => {
  host?.uninstall();
  host = null;
});

const rejection = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: unknown) => e,
  );

describe("contacts", () => {
  test("native hosts: permission states, the projection, and the contact shape", async () => {
    const book: Contact[] = [
      { id: "1", name: "Ada Lovelace", phones: [{ number: "010-1234-5678", label: "mobile" }] },
      { id: "2", name: null, phones: [] },
    ];
    const asked: unknown[] = [];
    host = installMockHost({
      platform: "android",
      plugins: {
        contacts: {
          methods: {
            checkPermission: () => ({ contacts: "prompt-with-rationale" }),
            requestPermission: () => ({ contacts: "granted" }),
            getContacts: (args) => {
              asked.push(args);
              return { contacts: book };
            },
          },
        },
      },
    });
    expect(await contacts.checkPermission()).toEqual({ contacts: "prompt-with-rationale" });
    expect(await contacts.requestPermission()).toEqual({ contacts: "granted" });
    expect(await contacts.getContacts({ projection: { name: false, phones: true } })).toEqual({ contacts: book });
    expect(asked).toEqual([{ projection: { name: false, phones: true } }]);
  });

  test("emails come only when asked for", async () => {
    const emails: ContactEmail[] = [{ address: "ada@example.com", label: "work" }];
    host = installMockHost({
      platform: "ios",
      plugins: {
        contacts: {
          methods: {
            getContacts: (args) => {
              const asked = (args as GetContactsOptions | undefined)?.projection?.emails === true;
              return { contacts: [{ id: "1", name: "Ada", phones: [], ...(asked ? { emails } : {}) }] };
            },
          },
        },
      },
    });
    expect((await contacts.getContacts({ projection: { emails: true } })).contacts[0]?.emails).toEqual(emails);
    expect((await contacts.getContacts()).contacts[0]?.emails).toBeUndefined();
  });

  test("browsers, Windows and Linux reject UNSUPPORTED", async () => {
    for (const platform of ["web", "windows", "linux"] as const) {
      host = installMockHost({ platform, plugins: {} });
      expect(contacts.isSupported("getContacts")).toBe(false);
      expect(isAkanNativeError(await rejection(contacts.checkPermission()), "UNSUPPORTED")).toBe(true);
      expect(isAkanNativeError(await rejection(contacts.getContacts()), "UNSUPPORTED")).toBe(true);
      host.uninstall();
      host = null;
    }
  });

  test("manifest: iOS, Android and macOS, reading with a usage text or READ_CONTACTS", () => {
    const plugin = { spec: "contacts", dir: `${import.meta.dir}/..`, manifest: manifest as never };
    for (const platform of ["windows", "linux"] as const) expect(pluginDecls([plugin], platform)).toEqual({});
    for (const platform of ["ios", "android", "macos"] as const) {
      expect(pluginDecls([plugin], platform)).toEqual({
        contacts: { methods: ["checkPermission", "requestPermission", "getContacts"], events: [] },
      });
    }
    expect(manifest.ios.infoPlist.NSContactsUsageDescription).toBeTruthy();
    expect(manifest.android.permissions).toEqual(["android.permission.READ_CONTACTS"]);
  });

  test("a Mac app has the usage text and the entitlement only with the plugin", () => {
    const right = "com.apple.security.personal-information.addressbook";
    const build = (plugins: { spec: string; dir: string; manifest: never }[], usageDescriptions = {}) => {
      const config = { app: { name: "Notes" }, permissions: {}, usageDescriptions } as never;
      const plist = macosInfoPlistEntries({ config, plugins });
      const rights = [appEntitlements(plist), sandboxEntitlements(plist)].map((granted) => granted[right] ?? false);
      return [plist.NSContactsUsageDescription, ...rights];
    };
    const plugin = { spec: "contacts", dir: `${import.meta.dir}/..`, manifest: manifest as never };
    expect(build([])).toEqual([undefined, false, false]);
    expect(build([], { NSContactsUsageDescription: "Find people." })).toEqual([undefined, false, false]);
    expect(build([plugin])).toEqual(["Use your contacts.", true, true]);
    expect(build([plugin], { NSContactsUsageDescription: "Find people." })).toEqual(["Find people.", true, true]);
  });
});

describe("contacts on macOS", () => {
  const book = [{ id: "1", name: "Ada", phones: [{ number: "010", label: null }] }];
  const mac = (before: number, after = before) =>
    fakeHost(desktop, (op) => {
      if (op === "contacts.read") return { contacts: book };
      return { status: op === "contacts.request" ? after : before };
    });
  const ops = ({ shell }: ReturnType<typeof mac>) => shell.map((s) => s.op.replace("contacts.", ""));

  test("the person is asked once, by the first call that needs an answer", async () => {
    const undecided = mac(0, 3);
    expect(await undecided.call("checkPermission")).toMatchObject({ result: { contacts: "prompt" } });
    expect(ops(undecided)).toEqual(["status"]);
    expect(await undecided.call("getContacts")).toMatchObject({ result: { contacts: book } });
    expect(ops(undecided)).toEqual(["status", "status", "request", "read"]);

    for (const [status, state] of [
      [1, "denied"],
      [2, "denied"],
      [3, "granted"],
      [4, "granted"],
    ] as const) {
      const decided = mac(status);
      expect(await decided.call("requestPermission")).toMatchObject({ result: { contacts: state } });
      expect(ops(decided)).toEqual(["status"]);
    }
  });

  test("a refusal reads nothing", async () => {
    for (const refused of [mac(0, 2), mac(1), mac(2)]) {
      expect(await refused.call("getContacts")).toMatchObject({ error: { code: "PERMISSION_DENIED" } });
      expect(ops(refused)).not.toContain("read");
    }
  });

  test("only the asked fields are read, and a wrong projection asks for nothing", async () => {
    const host = mac(3);
    const read = async (args?: unknown) => {
      await host.call("getContacts", args);
      return host.shell.at(-1)?.args;
    };
    expect(await read()).toMatchObject({ name: true, phones: true, emails: false });
    expect(await read({ projection: { name: false, emails: true } })).toMatchObject({
      name: false,
      phones: true,
      emails: true,
    });
    host.shell.length = 0;
    for (const args of [{ projection: { name: "yes" } }, { projection: [] }, [], "all"])
      expect(await host.call("getContacts", args)).toMatchObject({ error: { code: "INVALID_ARGS" } });
    expect(host.shell).toEqual([]);
  });
});
