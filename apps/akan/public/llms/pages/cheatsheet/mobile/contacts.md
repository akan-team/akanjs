# Contacts & Calendar

- Source: /cheatsheet/mobile/contacts
- Mirror: /llms/pages/cheatsheet/mobile/contacts.md
- Section: cheatsheet
- Category: Native
- Priority: P2

## Headings

- Pick A Contact (#pick-a-contact)
- Add An Event (#add-an-event)

## Content

### Pick A Contact

To invite, share with or pay someone, open the system's contact picker. The app asks for no permission and sees only the people the user picks. Name the plugin in native.plugins:

**apps/myapp/akan.config.ts**

```ts
native: {
  plugins: ["contact-picker"],
},
```

**apps/myapp/webkit/useContactPicker.tsx**

```ts
"use client";
import { contactPicker } from "akanjs/client/native/contact-picker";

export const useContactPicker = () => ({
  pick: async () => {
    if (!contactPicker.isSupported("pickContacts")) return null;
    const { contacts } = await contactPicker.pickContacts({ fields: ["name", "phones"], multiple: true });
    return contacts;
  },
  add: async (name: string, phone: string) => await contactPicker.addContact({ name, phones: [phone] }),
});
```

Method

iOS

Android

Browser

Desktop

- contact-picker

  - pickContacts: The system's picker. Of browsers, Chrome on Android has one.

  - addContact: A filled-in form on phones, a vCard file elsewhere.

- contacts

  - getContacts: The whole address book, after a permission.

Yes

No

**Keep a field to type in.** Desktops and most browsers have no picker, and `isSupported` is false there. In a browser, open the picker from a click.

**Closing the picker is an empty list,** not an error.

**Android 10 to 16 gives one person with one value.** It is a phone number or an email address, whichever comes first in `fields`. Android 17 and iOS give everything asked for, of several people.

**Say "added" only for `saved`.** Of the other results of `addContact`, only iOS tells `cancelled`. A browser and a desktop always answer `unknown`, and Android often does, even when the user saved.

Reading The Whole Address Book

An app about the address book itself, such as a dialer or a backup, takes the `contacts` permission and calls `contacts.getContacts()`. Names and phone numbers come by default, email addresses with `projection: { emails: true }`.

That permission is `READ_CONTACTS` on Android, and Google Play asks why the picker is not enough. From January 27, 2027 its rule is mandatory for every app that targets Android 17 or later. An app that only invites, shares or pays should not request it.

### Add An Event

The `calendar` plugin puts a booking or a deadline into the user's own calendar, without a permission. Phones open their calendar's form with everything filled in, and the user saves it. Desktops and browsers get an `.ics` file.

**apps/myapp/webkit/useCalendar.tsx**

```ts
"use client";
import { calendar } from "akanjs/client/native/calendar";

export const useCalendar = () => ({
  add: async (title: string, start: Date, minutes: number) => {
    const { result } = await calendar.addEvent({
      title,
      start: start.getTime(),
      end: start.getTime() + minutes * 60_000,
      location: "Main street 4",
      alertMinutes: 30,
    });
    return result === "saved";
  },
});
```

**Only iOS tells `saved` or `cancelled`.** Everywhere else the result is `unknown` as soon as the form or the file is open, so do not write "added" there.

**For whole days, set `allDay: true`.** The days are those `start` and `end` fall on where the device is, and the last one counts.

**Android leaves `alertMinutes` out.** Its form has no place for it, and the user's own default alert holds.

## Agent Notes

- Prefer the linked source docs for human-facing UI details and this Markdown mirror for agent context.
- Use this page as a task recipe, then verify with the relevant lint, test, or build command.

