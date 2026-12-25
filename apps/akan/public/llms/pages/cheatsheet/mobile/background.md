# Background

- Source: /cheatsheet/mobile/background
- Mirror: /llms/pages/cheatsheet/mobile/background.md
- Section: cheatsheet
- Category: Native
- Priority: P2

## Headings

- Sound (#background-sound)

## Content

### Sound

A phone stops an app soon after it leaves the screen. With `"audio"` in `native.background`, a sound the user started plays on. The desktops need no setting.

**apps/myapp/akan.config.ts**

```ts
native: {
  background: ["audio"],
},
```

Play an `<audio>` and fill in `navigator.mediaSession`, as in a browser. It draws the lock screen's controls, and a handler hears their buttons:

**apps/myapp/webkit/useEpisode.tsx**

```ts
"use client";

interface Episode {
  title: string;
  show: string;
  cover: string;
  url: string;
}

const audio = typeof Audio === "undefined" ? null : new Audio();

export const useEpisode = () => ({
  play: async (episode: Episode, onNext: () => void) => {
    if (!audio) return;
    audio.src = episode.url;
    if ("mediaSession" in navigator) {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: episode.title,
        artist: episode.show,
        artwork: [{ src: episode.cover, sizes: "512x512" }],
      });
      navigator.mediaSession.setActionHandler("nexttrack", onNext);
    }
    audio.onended = onNext;
    await audio.play();
  },
});
```

**Start it while the app is open.** Android refuses to start one from the background. The next track of a list may follow by itself.

**Play and pause need no handler.** Without one they act on the element that played last, and so does the seek bar. A call pauses the sound and gives it back.

**Ten minutes after a pause Android lets the app go.** Its controls leave the lock screen, and the user opens the app to play on.

**Use `<audio>` on iOS.** It stops a `<video>` and Web Audio when the app leaves the screen.

**The stores ask about it.** A release build prints what to write to App Review and in the Play Console.

## Agent Notes

- Prefer the linked source docs for human-facing UI details and this Markdown mirror for agent context.
- Use this page as a task recipe, then verify with the relevant lint, test, or build command.

