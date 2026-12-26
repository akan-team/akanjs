import { forgetOpenedText, type OpenFile, openText } from "../../../packages/desktop/src/openText.ts";
import { defineDesktopPlugin } from "../../../packages/desktop/src/plugin.ts";
import { checkContact, vcard } from "./common.ts";
import type { ContactPickerApi } from "./index.ts";

const ID = "contact-picker";

/** `open` is replaceable, so tests open nothing. */
export const createDesktopContactPicker = (open?: OpenFile) =>
  defineDesktopPlugin<Pick<ContactPickerApi, "addContact">>({
    id: ID,
    setup: (ctx) => forgetOpenedText(ctx, ID),
    methods: {
      async addContact(contact, ctx) {
        await openText(ctx, ID, { name: "contact.vcf", text: vcard(checkContact(contact)) }, open);
        return { result: "unknown" };
      },
    },
  });

export default createDesktopContactPicker();
