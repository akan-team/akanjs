import { definePlugin } from "../../../packages/core/src/index.ts";
import { web } from "./web.ts";

export type ContactField = "name" | "phones" | "emails";

export interface PickContactsOptions {
  /** What the app needs to know. With phones or emails here, only people who have one of them can be chosen. */
  fields: ContactField[];
  /** Default false. Android 10 to 16 lets the user pick one person either way. */
  multiple?: boolean;
}

export interface PickedPhone {
  /** As the address book stores it: no normalization, so "010-1234-5678" and "+82 10 1234 5678" both occur. */
  number: string;
  /** The label shown in the system Contacts app ("mobile", "home", a custom one), localized; null when it has none, always in a browser. */
  label: string | null;
}

export interface PickedEmail {
  address: string;
  label: string | null;
}

/** A field that was not asked for is null or empty. */
export interface PickedContact {
  name: string | null;
  phones: PickedPhone[];
  emails: PickedEmail[];
}

export interface NewContact {
  name: string;
  phones?: string[];
  emails?: string[];
}

/** "unknown": the system does not tell what became of it, so do not write "added". */
export type AddOutcome = "saved" | "cancelled" | "unknown";

/**
 * The system's own address book screens. The app asks for no permission and sees only what the user picks.
 * - pickContacts: CNContactPickerViewController (iOS), the Android 17 contact picker, the contacts app's list on
 *   Android 10 to 16, which hands over one phone number or one email address (of phones and emails, the one named
 *   first in `fields`), the Contact Picker API (Chrome on Android; from a click handler). Closing it resolves
 *   `contacts: []`; a second picker while one is open rejects CANCELLED. UNSUPPORTED on desktops.
 * - addContact: a filled-in form the user saves (iOS, Android), a vCard opened in the default app (desktop) or
 *   downloaded (web).
 */
export interface ContactPickerApi {
  pickContacts(options: PickContactsOptions): Promise<{ contacts: PickedContact[] }>;
  addContact(contact: NewContact): Promise<{ result: AddOutcome }>;
}

export const contactPicker = definePlugin<ContactPickerApi>("contact-picker", {
  methods: ["pickContacts", "addContact"],
  web,
});
