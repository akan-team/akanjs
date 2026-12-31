"use client";
import { type ReactNode, Suspense, use, useDeferredValue, useState } from "react";
import { usePageAddress } from "../usePageAddress";
import { StandingRead } from "./standingRead";
import { StreamBoundary, type StreamError } from "./StreamBoundary";

interface StreamDeferredProps<Value> {
  of: PromiseLike<Value>;
  fallback: ReactNode;
  error?: StreamError;
  keyOf: (thenable: object) => string;
  children: (value: Value) => ReactNode;
}
export const StreamDeferred = <Value,>({ of, fallback, error, keyOf, children }: StreamDeferredProps<Value>) => {
  const [standing] = useState(() => new StandingRead<Value>());
  const address = usePageAddress();
  const drawn = useDeferredValue(of);
  //? What another address of the page read makes way for this one's fallback at once.
  const shown = standing.addressOf(of, address) === standing.addressOf(drawn, address) ? drawn : of;
  return (
    <StreamBoundary resetKey={keyOf(shown)} error={error}>
      <Suspense fallback={fallback}>
        <Resolve of={standing.of(shown)}>{children}</Resolve>
      </Suspense>
    </StreamBoundary>
  );
};

interface ResolveProps<Value> {
  of: PromiseLike<Value>;
  children: (value: Value) => ReactNode;
}
const Resolve = <Value,>({ of, children }: ResolveProps<Value>) => children(use(of));
