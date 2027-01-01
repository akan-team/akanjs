"use client";
import {
  cn,
  debugFrame,
  DEFAULT_TOP_INSET,
  type InsetBreakpoint,
  insetBreakpoints,
  isClosingTransition,
  type PageState,
  usePage,
  usePathCtx,
  valuesByBreakpoint,
} from "akanjs/client";
import { type ReactNode, useLayoutEffect } from "react";
import { BiChevronLeft, BiX } from "react-icons/bi";

import { Link } from "../Link";
import { FrameSlotPortal } from "./FrameSlotPortal";

export interface NavbarProps {
  className?: string;
  children?: ReactNode;
  height?: number;
  title?: ReactNode;
  /** `true` draws the framework's back button; any other node is drawn in its place. */
  back?: ReactNode;
  /** Where the default back button goes when there is no history to go back to, as on a deep link. */
  backFallback?: string;
  left?: ReactNode;
  right?: ReactNode;
}

const widths: InsetBreakpoint[] = ["base", ...insetBreakpoints.map(([name]) => name)];
const drawnFrom: { [bp in InsetBreakpoint]: [shown: string, hidden: string] } = {
  base: ["block", "hidden"],
  sm: ["sm:block", "sm:hidden"],
  md: ["md:block", "md:hidden"],
  lg: ["lg:block", "lg:hidden"],
  xl: ["xl:block", "xl:hidden"],
  "2xl": ["2xl:block", "2xl:hidden"],
};

//? By CSS where the transition follows the width: the server that draws the bar first does not know it.
const BackIcon = ({ pageState }: { pageState?: PageState }) => {
  const { l } = usePage();
  const name = <span className="sr-only">{l("base.goBack")}</span>;
  const { transition, responsiveTransition } = pageState ?? {};
  if (!responsiveTransition)
    return (
      <>
        {isClosingTransition(transition) ? <BiX /> : <BiChevronLeft />}
        {name}
      </>
    );
  const types = valuesByBreakpoint(responsiveTransition);
  const drawnWhere = (closing: boolean) =>
    widths.map((name) => drawnFrom[name][isClosingTransition(types[name]) === closing ? 0 : 1]).join(" ");
  return (
    <>
      <BiX className={drawnWhere(true)} />
      <BiChevronLeft className={drawnWhere(false)} />
      {name}
    </>
  );
};

export const Navbar = ({
  back = false,
  backFallback,
  className,
  height,
  children,
  title,
  left,
  right,
}: NavbarProps) => {
  const pathCtx = usePathCtx();
  const pathRoute = pathCtx.location?.pathRoute;
  const path = pathRoute?.path;
  const registerFrameSlot = pathCtx.registerFrameSlot ?? (() => () => undefined);
  useLayoutEffect(() => {
    if (!path) return;
    debugFrame("navbar.mount", { path, height });
    return () => debugFrame("navbar.unmount", { path, height });
  }, [path, height]);
  useLayoutEffect(() => {
    if (!path) return;
    return registerFrameSlot({
      type: "topInset",
      scope: "page",
      source: "navbar",
      estimatedHeight: height ?? DEFAULT_TOP_INSET,
      height,
    });
  }, [registerFrameSlot, height, path]);
  const bar = (
    <div className={cn("flex size-full items-center gap-2 px-5", back && "ps-14", className)}>
      {left ? <div className="flex shrink-0 items-center gap-1">{left}</div> : null}
      {title ? <div className="min-w-0 flex-1 truncate text-base font-semibold">{title}</div> : null}
      {children}
      {right ? <div className="ms-auto flex shrink-0 items-center gap-1">{right}</div> : null}
    </div>
  );
  const backButton =
    back === true ? (
      <Link.Back className="text-4xl" fallback={backFallback}>
        <BackIcon pageState={pathRoute?.pageState} />
      </Link.Back>
    ) : (
      back
    );
  return (
    <>
      <FrameSlotPortal slot="topInset">{bar}</FrameSlotPortal>
      {back ? <FrameSlotPortal slot="topLeftAction">{backButton}</FrameSlotPortal> : null}
    </>
  );
};
