---
"akanjs": patch
"@akanjs/native": patch
"@akanjs/devkit": patch
---

An app on iPhone and Android can read and write NFC tags, such as a sticker on a shelf. Name `permissions: ["nfc"]`
under `native`, then:

```ts
import { nfc } from "akanjs/client/native/nfc";

const { records } = await nfc.readTag({ message: "Hold the phone to the shelf" });
await nfc.writeTag({ records: [{ type: "url", url: "https://shop.example.com/shelves/7" }] });
```

- A record is a `url`, a `text`, a `mime` or an `other`, in the page's own words: no bytes to take apart.
- A tag that moves away too early is written when it is held to the phone again.
- A tag that is locked, too small or no NDEF tag is refused with a reason in `error.data.reason`.
- Chrome on Android reads and writes with the same calls. Other browsers, iPads and desktop apps have no NFC:
  `nfc.getState()` answers `unsupported` there.

For a real iPhone, tick **NFC Tag Reading** on your App ID and make a new provisioning profile. It is a preview: no real
phone has tried it yet, so try your tags before you ship. An app without the permission is built as before. The new page
**Native → NFC Tags** has the rest.

API-compatible: only new names, and `"nfc"` in `NativePermission`.
