"use client";
import { isMcpView, isRouteControl, router, Translator, usePageActivityState } from "akanjs/client";
import { Component, type ReactNode, useEffect, useRef } from "react";
import { pageLocale } from "../../client/makePageProto";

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

  override render() {
    const { failure } = this.state;
    if (!failure) return this.props.children;
    if (isRouteControl(failure.error)) return null;
    return (
      <>
        {process.env.AKAN_PUBLIC_RENDER_ENV === "csr" ? <AskOnReturn /> : null}
        {this.#notice(failure.error)}
      </>
    );
  }

  #notice(failure: unknown) {
    const { error } = this.props;
    if (typeof error === "function") return error(failure, retry);
    return error === undefined ? <LoadFailed error={failure} /> : error;
  }
}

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

const LoadFailed = ({ error }: { error: unknown }) => {
  const lang = pageLocale();
  return (
    <div role="alert" className="flex w-full flex-col items-center justify-center gap-3 px-6 py-8 text-center text-sm">
      <p className="text-foreground/55">{Translator.translateByLocale(lang, "base.loadFailed")}</p>
      {process.env.NODE_ENV === "production" ? null : (
        <p className="max-w-md font-mono text-xs break-words text-foreground/40">
          {error instanceof Error ? error.message : String(error)}
        </p>
      )}
      {isMcpView() ? null : (
        <button
          type="button"
          onClick={retry}
          className="rounded-field border border-border px-3 py-1.5 text-xs font-medium text-foreground/70"
        >
          {Translator.translateByLocale(lang, "base.retry")}
        </button>
      )}
    </div>
  );
};
