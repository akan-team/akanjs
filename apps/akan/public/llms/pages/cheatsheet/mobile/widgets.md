# Widgets

- Source: /cheatsheet/mobile/widgets
- Mirror: /llms/pages/cheatsheet/mobile/widgets.md
- Section: cheatsheet
- Category: Native
- Priority: P2

## Headings

- Widget Setup (#widgets-setup)
- Templates And Data (#widget-templates)
- Live Activities (#live-activities)
- Buttons And Controls (#widget-actions)

## Content

Widgets

Widget Setup

A widget cannot host a web page, so the page describes it as a view tree in TypeScript and the app draws it natively: SwiftUI on iOS, RemoteViews on Android. The tree and its data are stored on the device, so the widget keeps showing while the app is closed, and a new layout ships with the page.

Field

iOS

Android

- Declared in widgets

  - kinds: Home screen and lock screen widgets.

  - liveActivities: Lock screen and Dynamic Island; an ongoing notification on Android.

  - controls: Control Center, lock screen and Action button controls (iOS 18).

Supported

Not available

**Ten per app on iOS.** Kinds, controls and the Live Activity share the ten places one widget extension holds.

**A device build needs an App Group.** Add `group.<bundle id>` (or `widgets.appGroup`) to the App IDs of the app and of `<bundle id>.widgets`, with a profile for each.

Templates And Data

Store a kind's template once, then send only data. Native calls belong in a webkit hook:

Node

What it draws

- vstack, hstack, zstack: Stack children; `spacing` sets the gap.

- text, symbol: Text with `{{path}}` filled from the data, and an SF Symbol (iOS only).

- image: A PNG named in `widgets.images`, which the widget extension carries: it fills its `frame` (iOS only).

- progress, gauge: A bar or a gauge from a number or a data path.

- timer, date: A live countdown and a formatted date, from epoch milliseconds.

- button: A tap target the app hears; see the last section.

**One tree per size.** `default` is required; `small`, `medium`, `large` and the lock screen sizes override it.

**Android can place one for the user.** `widget.requestPin()` asks the launcher to add it; iOS answers `UNSUPPORTED`, since users add widgets from the gallery.

Live Activities

A Live Activity follows one event, such as a delivery, until it ends. Its template names the lock screen view and the Dynamic Island regions, plus an `android` section for the notification:

With `push: true`, the `pushToken` event gives a token the server updates the activity with while the app sleeps:

**Data is the whole state, under 4 KB.** An update or a push replaces it, so send every field the template reads; keep long text in the app.

**Android has no activity push.** It shows an ongoing notification, promoted to a Live Update on Android 16 devices that have them; the page updates it.

Buttons And Controls

A `button` node and a control both arrive as the widget plugin's `action` event, even when the app was closed: taps wait until a page listens. A `toggle` path flips at once, so the widget redraws before the app hears of it.

**A control is a button, a toggle or a link.** A button arrives as `"press"`, a toggle as `"toggle"` with `on`, and `url` opens the app there.

**A button acts only in a widget.** In a Live Activity it draws its label and does nothing.

## Code Examples

### apps/myapp/akan.config.ts

```ts
native: {
  widgets: {
    kinds: [{ id: "order", name: "Order", families: ["small", "medium", "rectangular"] }],
    liveActivities: { kinds: ["delivery"] },
    controls: [{ id: "light", name: "Porch light", symbol: "lightbulb", toggle: true }],
    images: { logo: "public/widget-logo.png" },
  },
},
```

### apps/myapp/webkit/useOrderWidget.tsx

```ts
"use client";
import { w, widget } from "akanjs/client/native/widget";

const template = {
  default: w.vstack(
    [
      w.text("{{title}}", { font: "headline" }),
      w.progress("progress", { color: "accent" }),
      w.timer("eta", { font: "title2", weight: "bold" }),
    ],
    { align: "leading", spacing: 6 },
  ),
  url: "myapp://orders/{{id}}",
};

export const useOrderWidget = () => ({
  show: async (order: { id: string; title: string; progress: number; eta: number }) => {
    await widget.setTemplate({ kind: "order", template });
    await widget.setData({ kind: "order", data: order });
  },
});
```

### apps/myapp/webkit/useDelivery.tsx

```ts
"use client";
import { liveActivity } from "akanjs/client/native/live-activity";
import { w } from "akanjs/client/native/widget";

const template = {
  lockScreen: w.hstack([w.symbol("bicycle"), w.text("{{status}}"), w.spacer(), w.timer("eta")]),
  compactLeading: w.symbol("bicycle"),
  compactTrailing: w.timer("eta"),
  minimal: w.symbol("bicycle"),
  android: { title: "{{status}}", progress: "progress", timer: "eta", chip: "{{minutes}}m" },
};

export const useDelivery = () => ({
  start: async (data: { status: string; progress: number; eta: number; minutes: number }) => {
    await liveActivity.setTemplate({ kind: "delivery", template });
    return await liveActivity.start({ kind: "delivery", data, push: true });
  },
  update: async (id: string, data: Record<string, unknown>) => await liveActivity.update({ id, data }),
  end: async (id: string) => await liveActivity.end({ id, dismissal: "default" }),
});
```

### apps/myapp/srvkit/deliveryPush.ts

```ts
import { ApnsClient } from "@libs/util/srvkit";

const apns = new ApnsClient({ teamId, keyId, privateKey, bundleId });
await apns.sendLiveActivity(pushToken, {
  event: "update",
  data: { status: "Arriving", progress: 0.9, eta, minutes: 2 },
});
```

### apps/myapp/webkit/useOrderActions.tsx

```ts
"use client";
import { w, widget } from "akanjs/client/native/widget";

export const confirmButton = w.button("confirm", [w.symbol("checkmark"), w.text("Confirm")], {
  toggle: "confirmed",
});

export const useOrderActions = (onConfirm: () => Promise<void>) => ({
  listen: () =>
    widget.listen("action", (e) => {
      if (e.kind === "order" && e.action === "confirm") void onConfirm();
    }),
  setLight: async (on: boolean) => await widget.setControl({ id: "light", on }),
});
```

## Agent Notes

- Prefer the linked source docs for human-facing UI details and this Markdown mirror for agent context.
- Use this page as a task recipe, then verify with the relevant lint, test, or build command.

