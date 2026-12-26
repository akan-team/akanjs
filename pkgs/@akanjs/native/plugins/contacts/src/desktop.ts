// macOS: CNContactStore in the shell (native/desktop/src/contacts.rs), with iOS's answers. Windows gives its address
// book to packaged apps only and Linux desktops share none: the manifest gives those no implementation.
import { checkObject, invalidArgs } from "../../../packages/core/src/args.ts";
import { AkanNativeError } from "../../../packages/core/src/index.ts";
import { defineDesktopPlugin, type DesktopContext } from "../../../packages/desktop/src/plugin.ts";
import type { Contact, ContactsApi, PermissionState } from "./index.ts";

/** CNAuthorizationStatus: 0 notDetermined, 1 restricted, 2 denied, 3 authorized, 4 limited. */
export function permissionState(status: number): PermissionState {
  if (status === 0) return "prompt";
  return status === 3 || status === 4 ? "granted" : "denied";
}

const ask = async (op: "contacts.status" | "contacts.request", ctx: DesktopContext) =>
  permissionState(((await ctx.shell(op)) as { status: number }).status);

/** The state after the prompt, or the current one when there is nothing to ask. */
const permission = async (ctx: DesktopContext) => {
  const now = await ask("contacts.status", ctx);
  return now === "prompt" ? ask("contacts.request", ctx) : now;
};

function fields(options: unknown): { name: boolean; phones: boolean; emails: boolean } {
  const { projection } = checkObject(options ?? {});
  const asked = checkObject(projection ?? {}, "projection");
  const flag = (key: string, fallback: boolean) => {
    const value = asked[key] ?? fallback;
    if (typeof value !== "boolean") throw invalidArgs(`projection.${key} must be a boolean`);
    return value;
  };
  return { name: flag("name", true), phones: flag("phones", true), emails: flag("emails", false) };
}

export default defineDesktopPlugin<ContactsApi>({
  id: "contacts",
  methods: {
    checkPermission: async (_args, ctx) => ({ contacts: await ask("contacts.status", ctx) }),
    requestPermission: async (_args, ctx) => ({ contacts: await permission(ctx) }),
    async getContacts(options, ctx) {
      const read = fields(options);
      if ((await permission(ctx)) !== "granted")
        throw new AkanNativeError("PERMISSION_DENIED", "contacts access was denied");
      return (await ctx.shell("contacts.read", read)) as { contacts: Contact[] };
    },
  },
});
