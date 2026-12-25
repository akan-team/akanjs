# Receiving Shares

- Source: /cheatsheet/mobile/incoming
- Mirror: /llms/pages/cheatsheet/mobile/incoming.md
- Section: cheatsheet
- Category: Native
- Priority: P2

## Headings

- Join The Share Sheet (#share-setup)
- Show And Save (#incoming-page)

## Content

### Join The Share Sheet

Name what your app takes in `native.incoming`, and it appears in the share sheet for it. What arrives is kept on the device, and `page` shows it when the app opens.

**apps/myapp/akan.config.ts**

```ts
native: {
  incoming: {
    page: "/incoming",
    share: { text: true, links: true, files: ["image/*", "application/pdf"] },
  },
},
```

Field

iPhone

Android

Installed web app

- share

  - text: Plain text.

  - links: A web address, told apart from the words before it.

  - files: MIME types, up to `maxFiles` (10) at once.

Supported

Not available

**Android opens the app, an iPhone only saves.** iOS lets no app open from the share sheet. It shows that the item is saved, and the page shows it the next time the app opens. With notifications allowed, one brings the person there.

**An iPhone build needs an App Group.** Add `group.<bundle id>` (or `native.appGroup`) to the App IDs of the app and of `<bundle id>.share`, with a profile for each.

A web app declares the same page in its manifest. Chrome and Edge offer it once the app is installed:

**apps/myapp/page/_layout.tsx**

```ts
import { rootLayout, shareTarget } from "akanjs/client";

export default rootLayout()
  .manifest({ name: "My App", startUrl: "/", display: "standalone", shareTarget: shareTarget("/incoming") })
  .render(({ children }) => <>{children}</>);
```

### Show And Save

`useIncoming` lists what arrived for the signed-in account. Show it, save it when the person says so, then call `done`:

**apps/myapp/ui/SharedNotes.tsx**

```ts
"use client";
import { st, usePage } from "@apps/myapp/client";
import { useIncoming } from "akanjs/webkit";

export const SharedNotes = () => {
  const { l } = usePage();
  const { items, receiving, done } = useIncoming();
  return (
    <>
      {items.map((item) => (
        <article key={item.id}>
          <p>{item.text ?? item.title}</p>
          <p>{item.url}</p>
          {item.files.map((file) => (
            <img key={file.url} src={file.url} alt={file.name} />
          ))}
          <button
            onClick={async () => {
              await st.do.saveSharedNote(item);
              await done(item.id);
            }}
          >
            {l("note.signal.save")}
          </button>
        </article>
      ))}
      {receiving > 0 ? <p>{l("note.receiving")}</p> : null}
    </>
  );
};
```

- id (string): The same until `done`, after a restart too.

- title, text, url (string?): What the other app sent. Each may be missing.

- files ({ url, name, mime, size }[]): Copies on the device. `url` works in an `<img>` as it is.

- skipped ({ name, reason }[]): What was left out: `type`, `size`, `count` or `unreadable`.

**Never save without a press.** Any app or link can send an item, so treat it as you would treat text typed by a stranger.

**Send the id along.** A save that reached the server but lost its answer is tried again; the item's `id` lets the server see it twice and store it once.

**Upload a file as a File.** `new File([await fileBlob(file)], file.name, { type: file.mime })`, with `fileBlob` from `akanjs/client/native`.

**An item belongs to one account.** It goes to whoever is signed in when it arrives, or to the next to sign in, and is deleted after seven days. The inbox holds 500 MB.

## Agent Notes

- Prefer the linked source docs for human-facing UI details and this Markdown mirror for agent context.
- Use this page as a task recipe, then verify with the relevant lint, test, or build command.

