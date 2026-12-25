"use client";
import { useState } from "react";
import { flushSync } from "react-dom";

interface TakenClickProps {
  className?: string;
}
export const TakenClick = ({ className }: TakenClickProps) => {
  const [pinned, setPinned] = useState(0);
  const [swapped, setSwapped] = useState(false);
  return (
    <div className={className}>
      <button
        type="button"
        data-e2e="own"
        onClick={(event) => {
          event.stopPropagation();
          setPinned((count) => count + 1);
        }}
      >
        {`Pinned ${pinned}`}
      </button>
      <input type="checkbox" data-e2e="tick" aria-label="tick" onClick={(event) => event.stopPropagation()} />
      {swapped ? (
        <b>gone</b>
      ) : (
        <i data-e2e="swap" onClick={() => flushSync(() => setSwapped(true))}>
          swap
        </i>
      )}
    </div>
  );
};
