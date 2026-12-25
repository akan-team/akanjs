---
"akanjs": patch
---

`<Time>` of `akanjs/ui` shows a moment in the visitor's time zone, or in the one you name.

- `<Time date={order.createdAt} />` is drawn by the server in its own zone and moves to the visitor's when the page hydrates, without a hydration error. A date written with `dayjs(at).format()` stays in the server's.
- `<Time date={shop.opensAt} timeZone="Asia/Seoul" format="HH:mm" />` is the same text for everybody, in the first HTML already. Where a name is not known, such as `KST`, the visitor's zone is shown, with a warning in development.
- It draws a `<time>` element whose `dateTime` holds the exact moment. `format` takes a dayjs format, `YYYY-MM-DD HH:mm` when left out.

API-compatible: `Time` and `TimeProps` are new.
