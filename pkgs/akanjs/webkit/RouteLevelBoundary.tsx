"use client";
import { isRouteControl, router } from "akanjs/client";
import { Component, type ReactNode } from "react";
import type { FrameworkBoundary } from "./partBoundary";
import { RenderFailure } from "./RenderFailure";

interface RouteLevelBoundaryProps {
  children?: ReactNode;
}
interface RouteLevelBoundaryState {
  children?: ReactNode;
  failure: { error: unknown } | null;
}

//? Past the first byte a level's server error reaches the browser as a rethrow, and with no boundary above it React
//? unmounts the root (#441). Only a streamed error or a route control has a string digest: a client bug passes on.
export class RouteLevelBoundary
  extends Component<RouteLevelBoundaryProps, RouteLevelBoundaryState>
  implements FrameworkBoundary
{
  readonly ofLostPart = "pass";
  override state: RouteLevelBoundaryState = { children: this.props.children, failure: null };

  static getDerivedStateFromError(error: unknown): Partial<RouteLevelBoundaryState> {
    return { failure: { error } };
  }

  //? A refresh or a navigation hands the level a new payload, whose elements are new objects: it renders again.
  static getDerivedStateFromProps(
    props: RouteLevelBoundaryProps,
    state: RouteLevelBoundaryState,
  ): Partial<RouteLevelBoundaryState> | null {
    return props.children === state.children ? null : { children: props.children, failure: null };
  }

  override render() {
    const { failure } = this.state;
    if (!failure) return this.props.children;
    const { digest, message } = (failure.error ?? {}) as { digest?: unknown; message?: unknown };
    //? React's own words for a page whose answer ended before its last row.
    if (typeof digest !== "string" && message !== "Connection closed.") throw failure.error;
    if (isRouteControl(failure.error)) return null;
    return <RenderFailure error={failure.error} onRetry={retry} />;
  }
}

const retry = () => router.refresh();
