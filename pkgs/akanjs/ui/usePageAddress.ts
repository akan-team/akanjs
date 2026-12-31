"use client";
import { pageAddressContext } from "akanjs/client";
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
