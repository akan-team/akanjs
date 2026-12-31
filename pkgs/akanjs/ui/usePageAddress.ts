"use client";
import { usePathCtx } from "akanjs/client";
import { useRef } from "react";

/**
 * Which address a page that stays mounted from one to the next (`remount: false`) is at, `undefined` on any other page.
 * In a page stack it is told by its entry, as one path may be opened twice.
 */
export const usePageAddress = (): string | undefined => {
  const { location } = usePathCtx();
  return location?.pathRoute?.pageState?.remount === false ? (location.entryId ?? location.pathname) : undefined;
};

/** The address `read` was handed over at: a layout that keeps goes on with what it read at another. */
export const useAddressOf = (read: object | null): string | undefined => {
  const address = usePageAddress();
  const handed = useRef({ read, address });
  if (handed.current.read !== read) handed.current = { read, address };
  return handed.current.address;
};
