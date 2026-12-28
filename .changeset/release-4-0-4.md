---
"akanjs": patch
"@akanjs/cli": patch
"@akanjs/devkit": patch
---

Akan.js 4.0.4, a small patch. A form that starts at today's date gets it right, also in a tab left open overnight. Styles that one selector in the code had cost an app come back, and a window opened right after a reload vanishes less often. New is `useNow()`, which gives a component the time to draw by. Nothing in your code has to change.

**Upgrade notes**

Run `akan update`, `akan agent install` and `akan verify <app>`. `libs/util` and `libs/shared` are those of 4.0.3: `akan update` calls them older, and the commands it names for them change only the version noted in their `package.json`. Servers of 4.0.3 and 4.0.4 can run over one database and one Redis, and the tables stay the same: to go back, `git revert` the commit of the update, run `bun install` and build again. Nothing native changed, so installed phone apps take it as a web update.

What you may notice:

- **A `default` function runs again** for `new<Model>()`, `reset<Model>()` and the blank form after a save, and for a date in `Model.New` and `Load.Edit`. `Model.getDefault()` returns arrays, objects and function results of its own on each call.
- **`bun lint` and `akan verify` may warn** of a store whose first state reads the clock (`no-clock-in-store-state`). Nothing fails by it. `summary.store.ts` in `libs/shared` draws four such warnings, which a later version mends.
- **Styles that were missing** come back, where the code holds a selector such as `[hidden][data-id="room:1"]`: look over an app that seemed to lose its `md:` or `dark:` styles.

For those who tried a release candidate: those up to rc.7 read a filter with an empty field another way on SQLite, faster for most such lists and slower for some; 4.0.4 reads it as 4.0.3 does, and a database they counted opens as any other.

**Forms**

- **A new form asks a `default` function again:** `new<Model>()`, `reset<Model>()` and the blank form after `create<Model>InForm()` and `update<Model>InForm()`, also for one inside an embedded value. There `default: () => dayjs()` or a random id was worked out once, as the page loaded, so today's form could show yesterday's date and two records made in one tab could carry the same id. `Model.New` and `Load.Edit` did so already for every field but a date, and now do for a date too. A default the app gave, with `init<Model>(…, { default })` or `setDefault`, stays as given.

**Styles**

- **A selector of two attributes in code,** such as `document.querySelector('[hidden][data-id="room:1"]')`, no longer costs an app its `md:`, `hover:`, `dark:` and `print:` rules. The scan for class names took it for a property of Tailwind's, and everything after the rule made of it dropped out of that stylesheet, in dev and in a build: those rules, and the colors, fonts and animations of the theme. They come back with the update.

**Pages that change early, and parts that come late**

- **A page that changes before all of it has come to life,** as after a reload on a busy machine, has a part drawn twice (React's error #418) in fewer cases. A window opened by an early press, or what an app put into a host by `Portal`, could vanish. A late part that reads `usePageLocation()` starts with the query the server drew it with, and then follows a shallow move made meanwhile. The frame's own element for windows comes to life before the page that fills it. `Portal` waits for the part its host stands in, and finds a host that appears up to about five seconds after it.
- **`lazy(…, { suspense: true })`** keeps the server's HTML of a part, and what a visitor typed into it, until its code has taken over. The `loading` content came up for a moment as the code arrived. Beside `useNow` a part that is still not there after five seconds shows its loading content, because the right time counts more by then.

**The time to draw by**

- **`useNow()` of `akanjs/webkit`** answers the time to draw by, for a calendar that marks today, opening hours or a countdown. The server draws a page at one moment and the browser takes it over at another, perhaps after midnight or out of a cache. `useNow` answers the moment the page was drawn at on the server and while the browser takes over, and the browser's own clock right after that. It changes again when a new day begins, `useNow({ every: 60_000 })` on every minute. It settles the moment, not the time zone: set `i18n.timeZone`, or see the notes beside the hook.
- **In development,** the log of `akan start` names `useNow`, `<Time>` and `i18n.timeZone` under a hydration error whose two texts are times.

**The linter**

- **`no-clock-in-store-state`** warns of a store whose first state reads the clock or a random value, such as `from: dayjs().subtract(7, "day")`. A server makes that state once, so every visitor saw the time the server was started. Write `null` as the first value and read the clock in an action, an effect or the component that shows it.

**Left**

- After a page opened with values of its own is saved, the next blank form still repeats what a `default` function gave.
- React's error #418 still comes where `Portal` fills a part whose code takes longer than about five seconds, and where an app calls React's own createPortal into a part that comes late: use `Portal` there, or draw once the element's `ref` is called. What `Portal` puts into a late part can appear up to a second after it.

API-compatible: every declaration that changed gained an optional field, or is new, so existing code keeps compiling.
