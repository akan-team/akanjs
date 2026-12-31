"use client";
import type { Location } from "akanjs/client";
import { Component, type ReactNode } from "react";
import { CsrPageReadiness } from "./csrPageReadiness";
import { CsrRefresh } from "./csrRefresh";
import type { FrameworkBoundary } from "./partBoundary";
import { RenderFailure } from "./RenderFailure";

interface CsrPageBoundaryProps {
  /** What the page draws: another location starts afresh. */
  location: Location;
  /** On screen, or drawn ahead of it: a page that crashed is drawn again as the visitor comes back to it. */
  isWanted: boolean;
  children?: ReactNode;
}
interface CsrPageBoundaryState {
  locationId: string;
  isWanted: boolean;
  failure: { error: unknown } | null;
}

/**
 * Around a page of the CSR stack, above every boundary of the app's own. An error none of those caught would take the
 * React root away, the other pages and the app's frame with it, and leave the phone on a white screen.
 */
export class CsrPageBoundary
  extends Component<CsrPageBoundaryProps, CsrPageBoundaryState>
  implements FrameworkBoundary
{
  readonly ofLostPart = "hold";
  override state: CsrPageBoundaryState = {
    locationId: CsrRefresh.idOf(this.props.location),
    isWanted: this.props.isWanted,
    failure: null,
  };

  static getDerivedStateFromError(error: unknown): Partial<CsrPageBoundaryState> {
    return { failure: { error } };
  }

  static getDerivedStateFromProps(
    { location, isWanted }: CsrPageBoundaryProps,
    state: CsrPageBoundaryState,
  ): Partial<CsrPageBoundaryState> | null {
    const locationId = CsrRefresh.idOf(location);
    const isKept = locationId === state.locationId && (state.isWanted || !isWanted);
    return { locationId, isWanted, failure: isKept ? state.failure : null };
  }

  //? The layers that reported whether the page is drawn went with it, and a page drawn ahead is waited for until one does.
  override componentDidCatch() {
    const { entryId } = this.props.location;
    if (entryId) CsrPageReadiness.report(entryId, "boundary", false, true);
  }

  override componentWillUnmount() {
    this.#dropReport();
  }

  override render() {
    const { failure } = this.state;
    if (!failure) return this.props.children;
    return <RenderFailure error={failure.error} onRetry={this.#retry} />;
  }

  #dropReport() {
    const { entryId } = this.props.location;
    if (entryId) CsrPageReadiness.drop(entryId, "boundary");
  }

  readonly #retry = () => {
    this.#dropReport();
    this.setState({ failure: null });
  };
}
