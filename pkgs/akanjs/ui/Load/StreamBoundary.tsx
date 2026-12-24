"use client";
import { isMcpView, isRouteControl, router } from "akanjs/client";
import { Component, type ReactNode } from "react";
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

  override render() {
    const { failure } = this.state;
    if (!failure) return this.props.children;
    if (isRouteControl(failure.error)) return null;
    const { error } = this.props;
    if (typeof error === "function") return error(failure.error, retry);
    if (error !== undefined) return error;
    return <LoadFailed error={failure.error} onRetry={isMcpView() ? undefined : retry} />;
  }
}

const retry = () => router.refresh();
