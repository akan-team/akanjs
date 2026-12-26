"use client";
import { type ReactNode, Suspense, use, useEffect, useRef, useState } from "react";

declare global {
  var earlyInputLog: string[] | undefined;
  var earlyInputChunk: Promise<unknown> | undefined;
}

const log = (entry: string) => (globalThis.earlyInputLog ??= []).push(entry);

const Late = () => {
  if (globalThis.earlyInputChunk) use(globalThis.earlyInputChunk);
  const [text, setText] = useState("");
  const [, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
    document.documentElement.dataset.late = "1";
  }, []);
  return (
    <>
      <button id="late" type="button" onClick={() => log("late")}>
        late
      </button>
      <input id="lateText" value={text} onChange={(event) => setText(event.target.value)} />
      <output id="lateState">{text}</output>
    </>
  );
};

const LateDraft = () => {
  if (globalThis.earlyInputChunk) use(globalThis.earlyInputChunk);
  const field = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState("");
  useEffect(() => setDraft(`kept ${field.current?.value}`), []);
  return (
    <>
      <input id="lateDraft" ref={field} value={draft} onChange={(event) => setDraft(event.target.value)} />
      <output id="lateDraftState">{draft}</output>
    </>
  );
};

const Fields = () => {
  const [text, setText] = useState("");
  const [agreed, setAgreed] = useState(false);
  const [size, setSize] = useState("small");
  const [, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  return (
    <form
      id="form"
      onSubmit={(event) => {
        event.preventDefault();
        log(`submit ${text} ${agreed} ${size}`);
      }}
    >
      <input id="text" name="text" value={text} onChange={(event) => setText(event.target.value)} />
      <input id="agreed" type="checkbox" checked={agreed} onChange={(event) => setAgreed(event.target.checked)} />
      <select id="size" value={size} onChange={(event) => setSize(event.target.value)}>
        <option>small</option>
        <option>large</option>
      </select>
      <button id="send" type="submit">
        send
      </button>
      <output id="state">{`${text} ${agreed} ${size}`}</output>
    </form>
  );
};

const Composer = () => {
  const [words, setWords] = useState("");
  const [caret, setCaret] = useState(0);
  return (
    <textarea
      id="words"
      data-caret={caret}
      value={words}
      onChange={(event) => setWords(event.target.value)}
      onSelect={(event) => setCaret(event.currentTarget.selectionStart)}
    />
  );
};

const Pick = () => {
  const [isPicked, setIsPicked] = useState(false);
  return (
    <>
      <button id="pick" type="button" onClick={() => setIsPicked(true)}>
        pick
      </button>
      <button id="next" type="button" disabled={!isPicked}>
        next
      </button>
    </>
  );
};

export const EarlyInputDocument = (): ReactNode => (
  <html>
    <head>
      <title>early</title>
    </head>
    <body>
      <button id="press" type="button" onClick={() => log("press")}>
        <span id="icon">press</span>
      </button>
      <button id="other" type="button" onClick={() => log("other")}>
        other
      </button>
      <a id="link" href="#there" onClick={() => log("link")}>
        link
      </a>
      <Fields />
      <Composer />
      <Pick />
      <Suspense fallback={null}>
        <Late />
      </Suspense>
      <Suspense fallback={null}>
        <LateDraft />
      </Suspense>
    </body>
  </html>
);
