"use client";

import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { FrozenWork } from "./frozenWork";

declare global {
  var isRestored: boolean | undefined;
}

const Page = () => {
  const [seen, setSeen] = useState(0);
  const [count, setCount] = useState(0);
  useEffect(() => {
    document.addEventListener("visibilitychange", () => setSeen((times) => times + 1));
    window.addEventListener("pageshow", ({ persisted }) => (globalThis.isRestored = persisted));
  }, []);
  return (
    <>
      <button type="button" onClick={() => setTimeout(() => setCount((times) => times + 1))}>
        count
      </button>
      <output>{`${seen} ${count}`}</output>
    </>
  );
};

FrozenWork.watch();
createRoot(document.body.appendChild(document.createElement("div"))).render(<Page />);
