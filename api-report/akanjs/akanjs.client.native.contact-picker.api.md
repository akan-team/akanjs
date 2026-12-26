# `akanjs/client/native/contact-picker`

Generated from the declaration emit by `bun run api:report`. Do not edit it by hand.

```ts
export type AddOutcome = "cancelled" | "saved" | "unknown";

export type ContactField = "emails" | "name" | "phones";

export interface ContactPickerApi {
    pickContacts(options: PickContactsOptions): Promise<{
        contacts: PickedContact[];
    }>;
    addContact(contact: NewContact): Promise<{
        result: AddOutcome;
    }>;
}

export interface NewContact {
    name: string;
    phones?: string[];
    emails?: string[];
}

export interface PickContactsOptions {
    fields: ContactField[];
    multiple?: boolean;
}

export interface PickedContact {
    name: null | string;
    phones: PickedPhone[];
    emails: PickedEmail[];
}

export interface PickedEmail {
    address: string;
    label: null | string;
}

export interface PickedPhone {
    number: string;
    label: null | string;
}

export declare const contactPicker: import("akanjs/client/native.ts").Plugin<ContactPickerApi, Record<never, never>>;
```
