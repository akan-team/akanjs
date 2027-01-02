"use client";
import { type ReactNode, Suspense, use, useEffect, useRef, useState } from "react";

declare global {
  var earlyInputLog: string[] | undefined;
  var earlyInputChunk: Promise<unknown> | undefined;
  var earlyInputDrags: boolean | undefined;
  var earlyInputBeforeRedraw: (() => void) | undefined;
}

const log = (entry: string) => (globalThis.earlyInputLog ??= []).push(entry);

const Late = () => {
  if (globalThis.earlyInputChunk) use(globalThis.earlyInputChunk);
  const [text, setText] = useState("");
  const [note, setNote] = useState("drawn");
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
      <textarea id="lateNote" value={note} onChange={(event) => setNote(event.target.value)} />
      <output id="lateNoteState">{note}</output>
    </>
  );
};

const Picture = () => {
  if (globalThis.earlyInputChunk) use(globalThis.earlyInputChunk);
  return null;
};
/** React draws its fields, and leaves them again for what comes after them. */
const LateForm = () => {
  const [name, setName] = useState("");
  const [about, setAbout] = useState("drawn");
  const [color, setColor] = useState("red");
  const [isOn, setIsOn] = useState(false);
  const [size, setSize] = useState("small");
  const [, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
    globalThis.earlyInputBeforeRedraw?.();
  }, []);
  return (
    <form
      id="lateForm"
      onSubmit={(event) => {
        event.preventDefault();
        log(`save ${isOn} ${color}`);
      }}
    >
      <input
        id="lateName"
        value={name}
        onChange={(event) => {
          log(`name ${event.target.value}`);
          setName(event.target.value);
        }}
      />
      <output id="lateNameState">{name}</output>
      <textarea id="lateAbout" value={about} onChange={(event) => setAbout(event.target.value)} />
      <output id="lateAboutState">{about}</output>
      {["red", "green", "blue"].map((id) => (
        <input key={id} id={id} type="radio" name="color" checked={color === id} onChange={() => setColor(id)} />
      ))}
      <select id="lateSize" value={size} onChange={(event) => setSize(event.target.value)}>
        <option>small</option>
        <option>medium</option>
        <option>large</option>
      </select>
      <output id="lateSizeState">{size}</output>
      <input id="lateOn" type="checkbox" checked={isOn} onChange={() => setIsOn(!isOn)} />
      <button id="lateTurn" type="button" onClick={() => setIsOn(!isOn)}>
        turn
      </button>
      <button id="lateKeep" type="button" onClick={() => log(`keep ${isOn} ${color}`)}>
        keep
      </button>
      <button id="lateSave">save</button>
      <output id="lateFormState">{`${isOn} ${color}`}</output>
      <Picture />
    </form>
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

const Choice = () => {
  const [isOn, setIsOn] = useState(false);
  return (
    <>
      <button id="turn" type="button" role="switch" aria-checked={isOn} onClick={() => setIsOn(!isOn)}>
        turn
      </button>
      <button id="keep" type="button" onClick={() => log(`keep ${isOn}`)}>
        keep
      </button>
    </>
  );
};

const Drag = () => {
  const until = globalThis.earlyInputDrags ? performance.now() + 8 : 0;
  while (performance.now() < until);
  return null;
};
const Deed = () => {
  const [num, setNum] = useState(0);
  return (
    <>
      <form
        id="deedForm"
        action={() => {
          log("deed");
          setNum((was) => was + 1);
        }}
      >
        <button id="deed">deed</button>
        <output id="deedNum">{num}</output>
      </form>
      {Array.from({ length: 40 }, (_, idx) => (
        <Drag key={idx} />
      ))}
    </>
  );
};
const Aside = () => (
  <button id="aside" type="button" onClick={() => log("aside")}>
    aside
  </button>
);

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
      <Choice />
      <Suspense fallback={null}>
        <Late />
      </Suspense>
      <Suspense fallback={null}>
        <LateForm />
      </Suspense>
      <Suspense fallback={null}>
        <LateDraft />
      </Suspense>
      <Suspense fallback={null}>
        <Deed />
      </Suspense>
      <Suspense fallback={null}>
        <Aside />
      </Suspense>
    </body>
  </html>
);
