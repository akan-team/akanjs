"use client";
import { st } from "akanjs/store";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { MenuItem, MenuProps } from "./Menu";

export const useMenuOverflow = (items: MenuItem[], mode: NonNullable<MenuProps["mode"]>) => {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const LiRefs = useRef<HTMLLIElement[]>([]);
  const itemWidthsRef = useRef<number[]>([]);
  const innerWidth = st.use.innerWidth({ agent: false });

  const [overflowMenuItems, setOverflowMenuItems] = useState<MenuItem[]>([]);

  useLayoutEffect(() => {
    if (mode !== "horizontal") return;
    const menu = menuRef.current;
    if (!menu) return;
    const liList = LiRefs.current;
    const widths: number[] = [];
    liList.forEach((li) => {
      widths.push(li.getBoundingClientRect().width);
    });
    itemWidthsRef.current = widths;
    checkOverflow();
  }, []);

  useEffect(() => {
    checkOverflow();
  }, [innerWidth]);

  const checkOverflow = useCallback(() => {
    if (mode !== "horizontal" || !itemWidthsRef.current.length) return;
    const menu = menuRef.current;
    if (!menu) return;
    const totalWidth = menu.getBoundingClientRect().width;
    const widths = itemWidthsRef.current;
    const overflowItems: MenuItem[] = [];
    let accumulatedWidth = 0;
    for (let i = 0; i < widths.length; i++) {
      accumulatedWidth += widths[i];
      if (accumulatedWidth > totalWidth) {
        if (overflowItems.length === 0 && i - 1 >= 0) overflowItems.push(items[i - 1]);
        overflowItems.push(items[i]);
      }
    }
    setOverflowMenuItems(overflowItems);
  }, [items, mode]);

  return { menuRef, LiRefs, overflowMenuItems };
};
