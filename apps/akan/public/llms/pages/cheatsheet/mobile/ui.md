# UI & Keyboard

- Source: /cheatsheet/mobile/ui
- Mirror: /llms/pages/cheatsheet/mobile/ui.md
- Section: cheatsheet
- Category: Native
- Priority: P2

## Headings

- Page Transitions (#page-transitions)
- The Back Gesture (#gesture-back)
- The Frame Config (#frame-config)
- The Keyboard Inset (#keyboard-inset)
- Riding The Keys Yourself (#keyboard-ride)
- Opening The Keys From A Tap (#keyboard-focus)
- Anchoring The Content (#content-anchor)

## Content

UI & Keyboard

Page Transitions

Your app runs inside a native shell, yet every screen change lands like a web page swap. The user cannot tell whether they went deeper or sideways, and the back button is the only way out.

Give the page a `transition` in `.config()`. The mobile app shell then animates the change the way a native app does.

Words used on this page

Term

- Route depth: Path segments after the language and basePath: `/chat` is 1, `/chat/[chatId]` is 2.

- Safe area: Space the device itself covers, such as the notch, the status bar and the home indicator.

- Inset: Space the app reserves for its own bars, such as a navbar on top or a composer below.

- keyboard accessory layer: A layer that rides on top of the software keyboard and moves with it.

Set the transition

A detail page that slides in over its list:

**Five values.** `stack`, `bottomUp`, `fade`, `scaleOut` and `none`.

**The value also picks the drag.** Only `stack` and `bottomUp` come with a real back gesture.

What each one looks like

- stack — /csr/stack_en.mp4 — Pushes a page over the current one. Use it for drill-down screens such as detail, edit or settings.

- bottomUp — /csr/bottomup_en.mp4 — Opens a focused screen from the bottom that drags down to close. Use it for modal-like flows such as compose, picker or camera.

- fade — /csr/fade_en.mp4 — Switches context without suggesting a deeper level.

- scaleOut — /csr/scale_en.mp4 — A small scale motion. It is the Android default for deeper routes.

Platform defaults

Leave `transition` out and the platform and route depth pick one for you:

Transition

iOS — depth ≥ 2

Android — depth ≥ 2

Web · Root

- Drag to go back

  - stack: Slides in from the right.

  - bottomUp: Rises from the bottom.

- No drag

  - scaleOut: Scales up slightly into place.

  - fade: Cross-fades between pages.

  - none: Swaps instantly with no animation.

Default here

Only when written

The iOS and Android columns are routes at depth 2 or more. The last column covers the web at any depth and every platform at depth 1 or less.

The Back Gesture

Leave `gesture` to the platform default unless the page has a reason not to. iOS turns it on below the root; Android and the web leave it off, as their users expect.

How the value is decided

**Written wins.** A `gesture` written anywhere in the layout chain is used as-is.

**No animation, no drag.** Left unwritten, a page whose `transition` is `none` gets `false`, because there is nothing for the drag to move.

**Otherwise the platform decides.** `true` on iOS at route depth 2 or more, `false` everywhere else.

The two drags

- stack

  - Drag to the right, starting anywhere on the page.

  - Goes back past a third of the screen width, or on a quick flick even if it travelled less.

  - Hides the keyboard only once the touch is read as a drag.

- bottomUp

  - Drag down, starting near the top of the screen.

  - Closes past half the screen width; a shorter drag snaps back.

  - Hides the keyboard as soon as the drag starts.

**Intent before movement.** A `stack` touch stays pending until it travels 8px, then locks to drag or scroll by whichever axis moved clearly more (1.25×).

**Scrolling costs nothing.** While the touch is pending, nothing closes and the keyboard stays up.

**`gesture: true` does nothing on a `fade`, `scaleOut` or `none` page.** Those transitions attach no drag handler at all.

The Frame Config

One `.config()` object sets the whole page frame: animation, gesture, reserved space and caching. Write it on a layout and every route under it inherits it.

- transition ("none" | "fade" | "bottomUp" | "stack" | "scaleOut", default iOS stack · Android scaleOut · none on web and at depth ≤ 1): The animation played when this route is entered.

- gesture (boolean, default true on iOS at depth ≥ 2, else false): Drag to go back, attached only by the `stack` and `bottomUp` transitions.

- topInset (number | boolean | { base, sm?, md?, lg?, xl?, "2xl"? }, default the chrome's height in the app · 0 on web): Space reserved for a top bar: px, or px per breakpoint from its width up; `true` means 48px.

- bottomInset (number | boolean | { base, sm?, md?, lg?, xl?, "2xl"? }, default the chrome's height in the app · 0 on web): Space reserved for a bottom bar, in the same forms and with the same 48px meaning for `true`.

- overlay (boolean | "top" | "bottom", default false): Runs the page under that side's safe area and inset, so a translucent bar shows what scrolls beneath it.

- safeArea (boolean | "top" | "bottom" | { top?, bottom?, android? }, default iOS true · Android { android: "auto" } · web false): Device insets to reserve; `"top"` or `"bottom"` keeps one side. The web needs `fitCover`.

- safeArea.android ("auto" | "edge-to-edge" | "none", default "auto"): How Android measures the safe area; `none` reserves nothing.

- cache (boolean, default true at depth ≤ 1, else false): Keeps one page for the route, mounted in a hidden cache layer after you navigate away; its effects stop until it is shown again.

- topSafeAreaColor (string, default the background color): CSS color painted behind the top safe-area strip.

- bottomSafeAreaColor (string, default the background color): CSS color painted behind the bottom safe-area strip.

**The closest config wins.** A page's value overrides its layouts', while a `safeArea` object merges key by key.

**An inset can follow the width.** `.config({ topInset: { base: 48, md: 0 } })` reserves a phone-only bar, each key from its own width up. In the app, an inset the route leaves out takes the height of the chrome it renders. On the web, `safeArea` pads with the browser's safe area once the root layout sets `.viewport({ fitCover: true })`.

**Top-level routes stay still.** At depth 1 or less every platform defaults to `none`, no gesture and `cache: true`, so tabs switch instantly.

**A page nobody sees runs no effects.** A cached page, or one left without a transition, keeps its state and DOM but stops its effects until shown again. The page under a `stack` transition stays live for a swipe back, so bind a camera, a poll or a key handler with `usePageFocusEffect` from `akanjs/webkit`.

**Every history entry is a page of its own.** A push to the route you are on mounts a new page over the old one, which waits under it with its state; a replace updates the page in place. A `cache` route stays one page for the whole session. When the account changes (`setAuth`, `resetAuth`), the pages kept for the previous one are drawn again before they are shown, and the page on screen stays as it is until you leave it.

**A move made mid-transition is not lost.** Until a page that slides in shows, a newer move takes its place: a guard that refuses it redirects before it ever appears, and back cancels it. A move made while it slides runs once it has settled.

**The stack outlives a reload.** After a reload, or a WebView crash, back walks the same stack as before.

**On Android, back is the page's only while it has somewhere to go.** At the index with nothing under it, the system takes back, and the app stays warm instead of quitting.

The frame as CSS variables

The resolved numbers are published as CSS custom properties, so a component can reserve the same space as the page without any JavaScript:

Variable

- --akan-top-safe-area: Top safe area the page reserved, in px.

- --akan-bottom-safe-area: Bottom safe area the page reserved, in px.

- --akan-top-inset: The `topInset` in force at this width, in px.

- --akan-bottom-inset: The `bottomInset` in force at this width, in px.

- --akan-page-padding-top: Top safe area plus top inset: the top padding a page body needs; 0 under `overlay`.

- --akan-page-padding-bottom: Bottom safe area plus bottom inset: the bottom padding a page body needs; 0 under `overlay`.

- --akan-overlay-top: Under `overlay`, the top chrome the page runs beneath, for its scroller to pad by; 0 otherwise.

- --akan-overlay-bottom: Under `overlay`, the bottom chrome the page runs beneath, for its scroller to pad by; 0 otherwise.

- --akan-content-height: The usable height between the page's top and bottom chrome; on the web it follows the keyboard.

- --akan-keyboard-inset: Web only: the on-screen keyboard's height over the page bottom, in px.

Tailwind reads them directly: `h-(--akan-bottom-inset)` sizes a bar to the space the page reserved, and under `overlay` a scroller with `pb-(--akan-overlay-bottom)` scrolls its last row clear of the bar. The overlaid side's safe area is transparent unless the page colors it.

The Keyboard Inset

A chat input, a comment box, a support composer: anything pinned to the bottom must move with the software keyboard. Every platform reports the keyboard differently.

**Reserve the bar's space** with `bottomInset` in `.config()`.

**Wrap the composer** in `Layout.BottomInset` marked `keyboardSticky`. Akan moves it into the keyboard accessory layer for you.

**Keep the messages in place** with `contentAnchor="bottom"`, covered in the next section.

A chat page with all three steps:

**The declared height wins.** With `bottomInset` in `.config()`, `BottomInset` uses that height; without it, it measures its own content.

**Match the bar to the reservation** with `h-(--akan-bottom-inset)`, so the bar and the reserved space never disagree.

**The web gets it too.** On a server-rendered page the sticky bar rides above the keyboard as well. For a layout of your own, `useVisualViewportFrame()` from `akanjs/webkit` returns `{ keyboardHeight, height, offsetTop }` of the part left visible.

Where the keyboard height comes from

Akan reads the height from one of three sources, and the source decides how accurate the offset is:

Source

- native: The native runtime's keyboard plugin reported the exact height as the keyboard began to open.

- visualViewport: How much the visible viewport shrank; Android prefers it, elsewhere it fills in for the plugin.

- fallback: Neither reported a height, so it is 0: the keyboard is closed or could not be measured.

Keyboard state

In the mobile app shell, `useCsr().frameLayout.keyboard` carries three flags next to the height:

Field

- sticky: The route has at least one `keyboardSticky` slot; when `false`, the keyboard layer is hidden.

- frozen: A page transition is running, so the offset is held at 0 to keep out of its way.

- visible: A height is present and `frozen` is not set; branch on this, not on the height alone.

Riding The Keys Yourself

A full-screen panel of your own, such as a chat drawn over the page, sits outside `Layout.BottomInset`. In a native app, Akan's keyboard ride (`KeyboardRide`, which the app shell runs for you) moves whatever you mark, in step with the keys. There is nothing to import or switch on: the markers are plain attributes.

Marker

- data-akan-keyboard-ride: A rider: the element travels to its new place as a transform while the keys move. Mark the bar holding the field.

- data-akan-keyboard-ride="inset": A list's content: it takes the rise as bottom padding, so a list at its end stays there and still scrolls to its top.

- data-akan-keyboard-overlay: Around the focused field: the page keeps the whole screen and only the riders move, as a native chat screen does.

- --akan-keyboard-cover: On `<html>`: the px the keys cover. Without an overlay field the page box ends there, so size a fixed panel by it.

- nativeKeyboardEasing(): From `akanjs/client`: the keys' curve as a CSS `cubic-bezier(…)`, per platform, for a transition that must keep pace.

- CSS can read the state. — While the keys are up `<html>` carries `data-akan-keyboard`, and `--akan-keyboard-duration` and `--akan-keyboard-easing` hold the ride's timing.

- Yield while the list glides. — The scroller carries `data-akan-keyboard-glide` while it follows the keys. Skip your own scroll-to-end code while it is set.

- The web ignores the markers. — In a browser nothing reads them and `--akan-keyboard-cover` is unset, so give it a `0px` fallback.

Settings documented elsewhere

Setting

- navbarMotion: A `.config()` key: `page` moves the navbar with its page on every transition; the default `crossfade` keeps one bar.

- stackOn: A `.config()` key: the screen a deep link lays under the page, so Back has somewhere to go.

- native.ios.hideFormAccessoryBar: In `akan.config.ts`: leaves out the bar WebKit shows above the keyboard for a focused field.

Opening The Keys From A Tap

iOS opens the keys only for a focus made while the tap is handled, in Safari and in the app alike. A tap that sets store state for an effect to focus the field later can leave them down. Call `st.focus(name)` in the handler, or `focusField(name)` from `akanjs/client` in a store action, before its first `await`.

- Two names reach a field. — `data-akan-focus` on your own field, or a model field's setter name (`setTitleOnPost`), which `Field.*` already carries. A hidden, inert or disabled match is passed over.

- A field drawn by the tap still gets the keys. — When none is on screen yet, a hidden stand-in takes the focus during the tap and hands it over once the field appears, within `within` ms (1000). It returns `true` only when the field took the focus at once.

- The caret goes to the end. — Pass `caret: "start"`, `"all"` or `"keep"` to change it, and `preventScroll: true` to keep the page still.

Anchoring The Content

Moving the composer is half the job; the messages above it must stay where they were. That is `contentAnchor="bottom"`: it keeps the scroll position's distance from the bottom while the viewport resizes, the way a messenger does.

- Android — /android_keyboard_sticky.mp4 — The WebView frame stays still while Akan applies the keyboard offset, so the composer rides the keyboard instead of jumping above it.

- iOS — /ios_keyboard_sticky.mp4 — The `BottomInset` follows the native keyboard animation, and the messages keep their distance from the composer.

The composer inside the `BottomInset` is an ordinary Zone with a store-driven field:

**`keyboardSticky`** moves the `BottomInset` into the keyboard accessory layer so it follows the keyboard.

**`contentAnchor="bottom"`** keeps the bottom distance while the viewport resizes. `bottom` is the only value, and it works only together with `keyboardSticky`.

**The page stays a server component.** To start the chat scrolled to the bottom, add a tiny client helper inside the page or Zone that targets the Akan page content container.

A helper that scrolls the page it sits in to the bottom once:

**Search upward, not across the document.** During a transition several pages stay mounted, each with `.akan-page-content`, so `document.querySelector` can pick the wrong one; `closest()` finds this page's.

**Drop it anywhere in the page.** `<ScrollToBottomOnMount />` renders a hidden marker and nothing else.

**`contentAnchor` is a `BottomInset` option, not a `.config()` option.** Ordinary forms keep the default keyboard behaviour; only messenger-style screens opt in, locally.

## Code Examples

### apps/myapp/page/article/[articleId].tsx

```ts
import { Article, fetch } from "@apps/myapp/client";
import { ID } from "akanjs/base";
import { page } from "akanjs/client";

export default page()
  .param("articleId", ID)
  .config({ transition: "stack" })
  .render(({ articleId }) => {
    const { articleView } = fetch.viewArticle(articleId);
    return <Article.Zone.View view={articleView} />;
  });
```

### apps/myapp/page/chat/_index.tsx

```ts
import { ChatMessage } from "@apps/myapp/client";
import { page } from "akanjs/client";
import { Layout } from "akanjs/ui";

export default page()
  .config({
    topInset: true,
    bottomInset: 72,
    safeArea: true,
    transition: "stack",
  })
  .render(() => (
    <div>
      <div>{/* scrollable content */}</div>
      <Layout.BottomInset
        className="h-(--akan-bottom-inset)"
        keyboardSticky
        contentAnchor="bottom"
      >
        <ChatMessage.Zone.Composer />
      </Layout.BottomInset>
    </div>
  ));
```

### apps/myapp/ui/ChatPanel.tsx

```ts
import type { ReactNode } from "react";

interface ChatPanelProps {
  messages: ReactNode;
  composer: ReactNode;
}
export const ChatPanel = ({ messages, composer }: ChatPanelProps) => {
  return (
    <div className="fixed inset-x-0 top-0 flex h-[calc(100dvh-var(--akan-keyboard-cover,0px))] flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div data-akan-keyboard-ride="inset">{messages}</div> // [!code highlight]
      </div>
      <div className="shrink-0" data-akan-keyboard-overlay="" data-akan-keyboard-ride=""> // [!code highlight]
        {composer}
      </div>
    </div>
  );
};
```

### apps/myapp/lib/channel/channel.store.ts

```ts
import { focusField } from "akanjs/client";
import { store } from "akanjs/store";

//? The composer's field carries data-akan-focus={`composer:${composerKey}`}.
export class ChannelStore extends store("channel" as const, () => ({
  replyModeOf: {} as { [composerKey: string]: "other" | null },
})) {
  answerOther(composerKey: string) {
    focusField(`composer:${composerKey}`); // [!code highlight]
    this.set({ replyModeOf: { ...this.get().replyModeOf, [composerKey]: "other" } });
  }
}
```

### apps/myapp/lib/chatMessage/ChatMessage.Zone.tsx

```ts
"use client";
import { st, usePage } from "@apps/myapp/client";
import { Field } from "akanjs/ui";

interface ComposerProps {
  className?: string;
}
export const Composer = ({ className }: ComposerProps) => {
  const { l } = usePage();
  const chatMessageForm = st.use.chatMessageForm();
  return (
    <Field.Text
      className={className}
      label={l("chatMessage.content")}
      value={chatMessageForm.content}
      onChange={st.do.setContentOnChatMessage}
    />
  );
};
```

### apps/myapp/ui/Chat/ScrollToBottomOnMount.tsx

```ts
"use client";
import { useLayoutEffect, useRef } from "react";

export const ScrollToBottomOnMount = () => {
  const markerRef = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const pageContent = markerRef.current?.closest(".akan-page-content");
    pageContent?.scrollTo({ top: pageContent.scrollHeight });
  }, []);
  return <span ref={markerRef} hidden />;
};
```

## Agent Notes

- Prefer the linked source docs for human-facing UI details and this Markdown mirror for agent context.
- Use this page as a task recipe, then verify with the relevant lint, test, or build command.

