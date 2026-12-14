"use client";
import { createOverridable } from "../UiOverride";
import { ProgressBar } from "./ProgressBar";
import { Button, Input, Skeleton } from "./Skeleton";
import { Area, Spin } from "./Spin";

// One export per member, not the namespace: a `"use client"` module's exports become client-reference stubs, so
// `Loading.Skeleton` off one stub would be `undefined` on the server. `index.ts` assembles the namespace instead.
export const LoadingArea = /* @__PURE__ */ createOverridable("LoadingArea", Area);
export const LoadingButton = /* @__PURE__ */ createOverridable("LoadingButton", Button);
export const LoadingInput = /* @__PURE__ */ createOverridable("LoadingInput", Input);
export const LoadingProgressBar = /* @__PURE__ */ createOverridable("LoadingProgressBar", ProgressBar);
export const LoadingSkeleton = /* @__PURE__ */ createOverridable("LoadingSkeleton", Skeleton);
export const LoadingSpin = /* @__PURE__ */ createOverridable("LoadingSpin", Spin);
