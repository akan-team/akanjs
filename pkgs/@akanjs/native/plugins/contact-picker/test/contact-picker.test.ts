import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, readFileSync, statSync } from "node:fs";
import { basename, dirname } from "node:path";
import { pluginDecls } from "../../../packages/cli/src/lib/native-plugins.ts";
import { installMockHost, type MockHost } from "../../../packages/core/src/testing.ts";
import { type DesktopContext, limitExternalOpens } from "../../../packages/desktop/src/plugin.ts";
import contactsManifest from "../../contacts/native-plugin.json";
import manifest from "../native-plugin.json";
import { checkContact, checkPick, vcard } from "../src/common.ts";
import { createDesktopContactPicker } from "../src/desktop.ts";
import { contactPicker, type NewContact } from "../src/index.ts";

limitExternalOpens(false);

let host: MockHost | null = null;
const contactsBefore = Object.getOwnPropertyDescriptor(navigator, "contacts");
afterEach(() => {
  host?.uninstall();
  host = null;
  if (contactsBefore) Object.defineProperty(navigator, "contacts", contactsBefore);
  else Reflect.deleteProperty(navigator, "contacts");
});

const browserPicker = (select: (properties: string[], options: { multiple: boolean }) => Promise<unknown>) =>
  Object.defineProperty(navigator, "contacts", { value: { select }, configurable: true });

const codeOf = (run: () => unknown) => {
  try {
    run();
    return null;
  } catch (e) {
    return (e as { code?: string }).code;
  }
};
const rejection = (promise: Promise<unknown>) =>
  promise.then(
    () => null,
    (e: { code?: string }) => e.code,
  );

describe("contact-picker", () => {
  test("the app says what it needs to know", () => {
    expect(checkPick({ fields: ["phones"] })).toEqual({ fields: ["phones"], multiple: false });
    for (const bad of [undefined, {}, { fields: [] }, { fields: ["photo"] }, { fields: "name" }])
      expect(codeOf(() => checkPick(bad))).toBe("INVALID_ARGS");
    expect(codeOf(() => checkPick({ fields: ["name"], multiple: 1 }))).toBe("INVALID_ARGS");
  });

  test("a new contact needs a name", () => {
    expect(checkContact({ name: " Ada " })).toEqual({ name: "Ada", phones: [], emails: [] });
    for (const bad of [undefined, {}, { name: " " }, { name: "Ada", phones: "1" }, { name: "Ada", emails: [1] }])
      expect(codeOf(() => checkContact(bad))).toBe("INVALID_ARGS");
  });

  test("vCard: no text of a contact becomes a line of its own", () => {
    const card = vcard({ name: "Kim; Ada\nTEL:666", phones: ["010-1234-5678"], emails: ["ada@example.com"] });
    expect(card.split("\r\n")).toEqual([
      "BEGIN:VCARD",
      "VERSION:3.0",
      "N:;Kim\\; Ada\\nTEL:666;;;",
      "FN:Kim\\; Ada\\nTEL:666",
      "TEL:010-1234-5678",
      "EMAIL:ada@example.com",
      "END:VCARD",
      "",
    ]);
  });

  test("native hosts get the fields and the form", async () => {
    const seen: unknown[] = [];
    const picked = { name: null, phones: [{ number: "010-1234-5678", label: "mobile" }], emails: [] };
    host = installMockHost({
      platform: "android",
      plugins: {
        "contact-picker": {
          methods: {
            pickContacts: (args) => {
              seen.push(args);
              return { contacts: [picked] };
            },
            addContact: (args) => {
              seen.push(args);
              return { result: "saved" };
            },
          },
        },
      },
    });
    expect(await contactPicker.pickContacts({ fields: ["phones"] })).toEqual({ contacts: [picked] });
    expect(await contactPicker.addContact({ name: "Ada", emails: ["ada@example.com"] })).toEqual({ result: "saved" });
    expect(seen).toEqual([{ fields: ["phones"] }, { name: "Ada", emails: ["ada@example.com"] }]);
  });

  test("browsers: a picker only where there is one", async () => {
    host = installMockHost({ platform: "web" });
    expect(contactPicker.isSupported("pickContacts")).toBe(false);
    expect(await rejection(contactPicker.pickContacts({ fields: ["name"] }))).toBe("UNSUPPORTED");
    const asked: unknown[] = [];
    browserPicker(async (...args) => {
      asked.push(args);
      return [{ name: ["", "Ada"], tel: ["1", "2"] }, {}];
    });
    expect(contactPicker.isSupported("pickContacts")).toBe(true);
    expect(await contactPicker.pickContacts({ fields: ["name", "phones", "phones"], multiple: true })).toEqual({
      contacts: [
        {
          name: "Ada",
          phones: [
            { number: "1", label: null },
            { number: "2", label: null },
          ],
          emails: [],
        },
        { name: null, phones: [], emails: [] },
      ],
    });
    expect(asked).toEqual([[["name", "tel"], { multiple: true }]]);
  });

  test("browsers: closed is empty, a second picker is CANCELLED, no click is PERMISSION_DENIED", async () => {
    host = installMockHost({ platform: "web" });
    browserPicker(async () => []);
    expect(await contactPicker.pickContacts({ fields: ["emails"] })).toEqual({ contacts: [] });
    for (const [name, code] of [
      ["InvalidStateError", "CANCELLED"],
      ["SecurityError", "PERMISSION_DENIED"],
    ] as const) {
      browserPicker(() => Promise.reject(new DOMException("no", name)));
      expect(await rejection(contactPicker.pickContacts({ fields: ["emails"] }))).toBe(code);
    }
  });

  test("desktops open a vCard and cannot say what became of it", async () => {
    const opened: string[] = [];
    const plugin = createDesktopContactPicker(async (path) => void opened.push(path));
    const ctx = { app: { id: `dev.akan.contact-picker-test-${process.pid}` } } as unknown as DesktopContext;
    const add = (contact: NewContact) => plugin.methods.addContact?.(contact, ctx as never);
    expect(await add({ name: "Ada" })).toEqual({ result: "unknown" });
    expect(await add({ name: "Grace" })).toEqual({ result: "unknown" });
    const [first = "", second = ""] = opened;
    expect(basename(first)).toBe("contact.vcf");
    expect(readFileSync(first, "utf8")).toContain("FN:Ada\r\n");
    expect(readFileSync(second, "utf8")).toContain("FN:Grace\r\n");
    if (process.platform !== "win32") expect(statSync(dirname(first)).mode & 0o777).toBe(0o700);
    await plugin.setup?.(ctx);
    expect(existsSync(first) || existsSync(second)).toBe(false);
  });

  test("manifest: no Android permission, a usage text `contacts` can stand beside, no picker on desktops", () => {
    const plugin = { spec: "contact-picker", dir: `${import.meta.dir}/..`, manifest: manifest as never };
    for (const platform of ["ios", "android"] as const)
      expect(pluginDecls([plugin], platform)).toEqual({
        "contact-picker": { methods: ["pickContacts", "addContact"], events: [] },
      });
    for (const platform of ["macos", "windows", "linux"] as const)
      expect(pluginDecls([plugin], platform)).toEqual({ "contact-picker": { methods: ["addContact"], events: [] } });
    expect("permissions" in manifest.android).toBe(false);
    expect(manifest.ios.infoPlist).toEqual(contactsManifest.ios.infoPlist);
  });
});
