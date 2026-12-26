import { download } from "../../../packages/core/src/download.ts";
import { errorMessage, errorName } from "../../../packages/core/src/errors.ts";
import { AkanNativeError, defineWebPlugin } from "../../../packages/core/src/index.ts";
import { checkContact, checkPick, vcard } from "./common.ts";
import type { ContactField, ContactPickerApi, PickContactsOptions } from "./index.ts";

type Property = "name" | "tel" | "email";

interface ContactsManager {
  select(properties: Property[], options: { multiple: boolean }): Promise<Partial<Record<Property, string[]>>[]>;
}

const PROPERTIES: Record<ContactField, Property> = { name: "name", phones: "tel", emails: "email" };

const contactsManager = (): ContactsManager | undefined =>
  typeof navigator === "undefined" ? undefined : (navigator as Navigator & { contacts?: ContactsManager }).contacts;

const pickWith = (manager: ContactsManager) => async (options: PickContactsOptions) => {
  const { fields, multiple } = checkPick(options);
  const properties = [...new Set(fields.map((field) => PROPERTIES[field]))];
  return await manager.select(properties, { multiple }).then(
    (picked) => ({
      contacts: picked.map(({ name, tel, email }) => ({
        name: name?.find(Boolean) ?? null,
        phones: (tel ?? []).map((number) => ({ number, label: null })),
        emails: (email ?? []).map((address) => ({ address, label: null })),
      })),
    }),
    (error: unknown) => {
      if (errorName(error) === "InvalidStateError") throw new AkanNativeError("CANCELLED", errorMessage(error));
      throw AkanNativeError.from(error);
    },
  );
};

export const web = defineWebPlugin<ContactPickerApi>({
  methods: {
    // Absent where the browser has no picker, so isSupported("pickContacts") is false there.
    get pickContacts() {
      const manager = contactsManager();
      return manager && pickWith(manager);
    },
    async addContact(contact) {
      const checked = checkContact(contact);
      download(new Blob([vcard(checked)], { type: "text/vcard" }), "contact.vcf");
      return { result: "unknown" };
    },
  },
});
