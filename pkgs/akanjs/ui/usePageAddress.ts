"use client";
import { frameScopeContext, pageAddressContext, usePathCtx } from "akanjs/client";
import { useContext, useRef } from "react";

/** The address a page that stays mounted from one to the next (`remount: false`) is at; `undefined` outside of one. */
export const usePageAddress = (): string | undefined => useContext(pageAddressContext);

/** The address `read` was handed over at: a part of the page may go on with what it read at another. */
export const useAddressOf = (read: object | null): string | undefined => {
  const address = usePageAddress();
  const handed = useRef({ read, address });
  if (handed.current.read !== read) handed.current = { read, address };
  return handed.current.address;
};

/** Names the page this is on in an app's stack of pages; `undefined` on the web, and in a layout that keeps around them. */
export const usePageKey = (): string | undefined => {
  const { pageKey } = usePathCtx();
  return useContext(frameScopeContext) === "kept" ? undefined : pageKey;
};
