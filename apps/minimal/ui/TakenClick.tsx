"use client";
import { useState } from "react";

interface TakenClickProps {
  className?: string;
}
export const TakenClick = ({ className }: TakenClickProps) => {
  const [pinned, setPinned] = useState(0);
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
    </div>
  );
};
