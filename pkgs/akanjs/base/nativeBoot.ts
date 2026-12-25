import type { AkanNativeBoot } from "@akanjs/native/core";

/** What a native shell's init.js left for the page before its first script; a browser tab has none. */
export const nativeBoot = () => (globalThis as { __AKAN_NATIVE__?: Partial<AkanNativeBoot> }).__AKAN_NATIVE__;
