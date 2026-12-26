"use client";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";

const controlSelector =
  "a[href], button, input:not([type='file']), select, textarea, summary, [contenteditable], [tabindex]";

/** For a box that takes a click: with nothing in it that a key can reach, the box is the button. */
export const usePressBox = (onPress: () => void) => {
  const ref = useRef<HTMLDivElement>(null);
  const [isBare, setIsBare] = useState(false);
  useEffect(() => {
    setIsBare(!ref.current?.querySelector(controlSelector));
  });
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.target !== event.currentTarget || (event.key !== "Enter" && event.key !== " ")) return;
    event.preventDefault();
    onPress();
  };
  return { ref, onClick: onPress, ...(isBare ? { role: "button", tabIndex: 0, onKeyDown } : null) };
};
