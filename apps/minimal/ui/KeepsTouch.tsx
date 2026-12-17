"use client";
import { type SyntheticEvent, useState } from "react";

interface KeepsTouchProps {
  className?: string;
}
export const KeepsTouch = ({ className }: KeepsTouchProps) => {
  const [count, setCount] = useState(0);
  const keep = (event: SyntheticEvent) => {
    event.stopPropagation();
  };
  return (
    <section className={className} onPointerDown={keep} onTouchStart={keep}>
      <button type="button" data-e2e="kept-button" onClick={() => setCount(count + 1)}>
        {count}
      </button>
    </section>
  );
};
