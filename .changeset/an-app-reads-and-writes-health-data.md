---
"akanjs": patch
"@akanjs/native": patch
"@akanjs/devkit": patch
---

An app on iPhone and Android 14 or newer can read steps, heart rate, weight, sleep and workouts, and write weight and
workouts. Name the types under `native`, with the page of your app that says what you do with them:

```ts
native: {
  health: { read: ["steps", "sleep"], write: ["weight"], page: "/privacy" },
},
```

```ts
import { health } from "akanjs/client/native/health";

await health.requestAccess();
const { days } = await health.readDaily({ type: "steps", from: "2027-01-08", to: "2027-01-14" });
await health.writeSamples({ type: "weight", samples: [{ key: "12", start: Date.now(), kg: 61.2 }] });
```

- The build asks the system for the types you name and for nothing else.
- A person who refuses a type looks like one without data: an empty list, on both systems.
- Writing the same `key` again replaces the record, and `own: true` marks what your app wrote.
- The page alone gets the data. It is never in a log or an error message.
- Browsers, desktop apps and an Android work profile have no health data: `health.isSupported("readDaily")` is `false`
  there.

For an iPhone, tick **HealthKit** on your App ID and make a new provisioning profile. A text of your own for its question
needs 12 letters or more, or HealthKit ends the app as it asks: the build says so now. Both stores ask for a privacy policy
and forbid advertising with the data, and Google Play wants a declaration. It is a preview: no real phone has tried it
yet. An app without the setting is built as before. The new page **Native → Health Data** has the rest.

API-compatible: `akanjs/client/native/health` and the optional setting `native.health` are new.
