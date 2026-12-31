"use client";
import { isMcpView, isRouteControl, router, usePageActivityState } from "akanjs/client";
import { Component, type ReactNode, useEffect, useRef } from "react";
import { LoadFailed } from "./LoadFailed";

export type StreamError = ReactNode | ((error: unknown, retry: () => void) => ReactNode);

interface StreamBoundaryProps {
  resetKey: string;
  error?: StreamError;
  children: ReactNode;
}
interface StreamBoundaryState {
  resetKey: string;
  failure: { error: unknown } | null;
}

//? Past the shell React rethrows a rejection in the browser, and with no boundary above it unmounts the root (#441).
export class StreamBoundary extends Component<StreamBoundaryProps, StreamBoundaryState> {
  override state: StreamBoundaryState = { resetKey: this.props.resetKey, failure: null };

  static getDerivedStateFromError(error: unknown): Partial<StreamBoundaryState> {
    return { failure: { error } };
  }

  static getDerivedStateFromProps(
    props: StreamBoundaryProps,
    state: StreamBoundaryState,
  ): Partial<StreamBoundaryState> | null {
    return props.resetKey === state.resetKey ? null : { resetKey: props.resetKey, failure: null };
  }

  get ofLostPart() {
    return this.props.error === undefined ? "hold" : undefined;
  }

  override render() {
    const { failure } = this.state;
    if (!failure) return this.props.children;
    if (isRouteControl(failure.error)) return null;
    return (
      <>
        {process.env.AKAN_PUBLIC_RENDER_ENV === "csr" ? <AskOnReturn /> : null}
        {noticeOf(this.props.error, failure.error, retry)}
      </>
    );
  }
}

/** What stands in place of a list that could not be read. */
export const noticeOf = (error: StreamError | undefined, failure: unknown, retry: () => void) => {
  if (typeof error === "function") return error(failure, retry);
  if (error !== undefined) return error;
  return <LoadFailed error={failure} onRetry={isMcpView() ? undefined : retry} />;
};

const retry = () => router.refresh();

/** A page of a phone app stays in the stack with what failed in it: it is asked again as the visitor comes back. */
const AskOnReturn = () => {
  const { activity } = usePageActivityState();
  const hasLeftRef = useRef(false);
  if (activity !== "current") hasLeftRef.current = true;
  useEffect(() => {
    if (activity !== "current" || !hasLeftRef.current) return;
    hasLeftRef.current = false;
    retry();
  }, [activity]);
  return null;
};
