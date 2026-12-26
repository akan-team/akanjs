"use client";
import { useRef } from "react";

interface Held<T> {
  value: T | null;
  isOpen: boolean;
  openNum: number;
}

//? A modal its parent unmounts on close has no exit to play: keep it mounted with what it last showed, and key it by
//? `openNum` so the next open starts fresh.
export const useKeepOnClose = <T,>(current: T | null | undefined) => {
  const heldRef = useRef<Held<T>>({ value: null, isOpen: false, openNum: 0 });
  const isOpen = current !== null && current !== undefined;
  if (isOpen && !heldRef.current.isOpen) heldRef.current.openNum += 1;
  if (isOpen) heldRef.current.value = current;
  heldRef.current.isOpen = isOpen;
  return { value: heldRef.current.value, isOpen, openNum: heldRef.current.openNum };
};
