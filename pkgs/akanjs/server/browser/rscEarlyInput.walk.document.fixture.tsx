"use client";
import { type ReactNode, Suspense, use, useEffect, useState } from "react";

declare global {
  var earlyWalkChunks: Record<string, PromiseWithResolvers<void>> | undefined;
  var earlyWalkLog: string[] | undefined;
}

const chunkOf = (id: string) => {
  const chunk = globalThis.earlyWalkChunks?.[id];
  if (chunk) use(chunk.promise);
};
const Rest = ({ id }: { id: string }) => {
  chunkOf(id);
  return null;
};

/** React draws the fields of one that `isLeft`, and leaves them again for what comes after them. */
const Part = ({ id, isLeft }: { id: string; isLeft?: boolean }) => {
  if (!isLeft) chunkOf(id);
  const [held, setHeld] = useState({ text: "", note: "drawn", flip: false, tick: false, color: "red", size: "s" });
  const [isTurned, setIsTurned] = useState(false);
  const [, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
    document.documentElement.dataset[id] = "1";
  }, []);
  const state = JSON.stringify(held);
  const log = (entry: string) => (globalThis.earlyWalkLog ??= []).push(`${id} ${entry} ${isTurned} ${state}`);
  return (
    <form
      id={id}
      onSubmit={(event) => {
        event.preventDefault();
        log("send");
      }}
    >
      <input
        id={`${id}-text`}
        style={{ width: 400 }}
        value={held.text}
        onChange={(event) => setHeld({ ...held, text: event.target.value })}
      />
      <textarea
        id={`${id}-note`}
        style={{ width: 400, height: 24, resize: "none" }}
        value={held.note}
        onChange={(event) => setHeld({ ...held, note: event.target.value })}
      />
      <input
        id={`${id}-flip`}
        type="checkbox"
        checked={held.flip}
        onChange={() => setHeld({ ...held, flip: !held.flip })}
      />
      <input
        id={`${id}-tick`}
        type="checkbox"
        checked={held.tick}
        onChange={(event) => setHeld({ ...held, tick: event.target.checked })}
      />
      {["red", "green", "blue"].map((color) => (
        <input
          key={color}
          id={`${id}-${color}`}
          type="radio"
          name={`${id}-color`}
          checked={held.color === color}
          onChange={() => setHeld({ ...held, color })}
        />
      ))}
      <select id={`${id}-size`} value={held.size} onChange={(event) => setHeld({ ...held, size: event.target.value })}>
        {["s", "m", "l"].map((size) => (
          <option key={size}>{size}</option>
        ))}
      </select>
      <button
        id={`${id}-turn`}
        type="button"
        onClick={() => {
          log("turn");
          setIsTurned(!isTurned);
        }}
      >
        turn
      </button>
      <button id={`${id}-keep`} type="button" onClick={() => log("keep")}>
        keep
      </button>
      <button id={`${id}-send`}>send</button>
      <output id={`${id}-state`} hidden>
        {state}
      </output>
      {isLeft ? <Rest id={id} /> : null}
    </form>
  );
};

export const EarlyWalkDocument = (): ReactNode => (
  <html>
    <head>
      <title>walk</title>
    </head>
    <body>
      <Part id="a" />
      <Suspense fallback={null}>
        <Part id="b" />
      </Suspense>
      <Suspense fallback={null}>
        <Part id="c" isLeft />
      </Suspense>
    </body>
  </html>
);
