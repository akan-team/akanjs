"use client";
import { useEffect, useRef, useState } from "react";

/** The text under the person's hands, `null` once it is settled. What `value` becomes because of it is not written back
 *  over it, since a text half typed stands for another value or none; a value from anywhere else replaces it. */
export const useTypedText = <Value>(value: Value, read: (text: string) => Value) => {
  const [typed, setTyped] = useState<{ text: string } | null>(null);
  const isOwn = useRef(false);

  useEffect(() => {
    if (typed && !isOwn.current && !Object.is(read(typed.text), value)) setTyped(null);
  }, [value]);
  useEffect(() => {
    isOwn.current = false;
  });

  return {
    typed: typed?.text ?? null,
    keep: (text: string) => {
      isOwn.current = true;
      setTyped({ text });
    },
    settle: () => {
      setTyped(null);
    },
  };
};
