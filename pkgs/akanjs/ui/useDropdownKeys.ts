"use client";
import { useEscapeKey } from "akanjs/webkit";
import { type KeyboardEvent, type MouseEvent, type RefObject, useEffect, useRef } from "react";
import { focusablesIn, focusOnceShown, typingSelector } from "./focusables";

interface DropdownKeysSetup {
  opened: boolean;
  /** Holds the trigger. */
  rootRef: RefObject<HTMLElement | null>;
  menuRef: RefObject<HTMLElement | null>;
  close: () => void;
}

const stepTo = (key: string, at: number, count: number) => {
  if (key === "ArrowDown") return (at + 1) % count;
  if (key === "ArrowUp") return at <= 0 ? count - 1 : at - 1;
  if (key === "Home") return 0;
  return key === "End" ? count - 1 : null;
};

/**
 * The keys of a menu drawn at the end of the page: opened by a key it takes focus, the arrows, Home and End walk it, and
 * Escape or Tab past either end closes it onto its trigger. A pointer's focus stays where the pointer put it.
 */
export const useDropdownKeys = ({ opened, rootRef, menuRef, close }: DropdownKeysSetup) => {
  const openedByKey = useRef(false);
  const focusTrigger = () => focusablesIn(rootRef.current)[0]?.focus({ preventScroll: true });
  const closeOntoTrigger = () => {
    close();
    focusTrigger();
  };
  useEscapeKey(opened, closeOntoTrigger);
  useEffect(() => {
    if (opened && openedByKey.current) return focusOnceShown(() => focusablesIn(menuRef.current)[0]);
  }, [opened]);
  return {
    /** A click a key made carries no count. */
    onTriggerClick: (event: MouseEvent) => {
      openedByKey.current = event.detail === 0;
    },
    onItemClick: (event: MouseEvent) => {
      if (event.detail === 0) focusTrigger();
    },
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
      if (!opened || event.defaultPrevented || event.nativeEvent.isComposing) return;
      const target = event.target as Element;
      const isInMenu = !!menuRef.current?.contains(target);
      //? An overlay an item opened portals away, yet its keys still arrive here through the React tree.
      if (!isInMenu && !rootRef.current?.contains(target)) return;
      const items = focusablesIn(menuRef.current);
      const at = items.indexOf(target as HTMLElement);
      if (event.key === "Tab") {
        if (!isInMenu && (event.shiftKey || !items.length)) return;
        if (isInMenu && (event.shiftKey ? at > 0 : at < items.length - 1)) return;
        event.preventDefault();
        if (isInMenu) closeOntoTrigger();
        else items[0]?.focus();
        return;
      }
      if (!items.length || (isInMenu && target.matches(typingSelector))) return;
      const next = stepTo(event.key, at, items.length);
      if (next === null) return;
      event.preventDefault();
      items[next]?.focus();
    },
  };
};
