"use client";
import { config, useSpring } from "@react-spring/web";
import { cn, usePage } from "akanjs/client";
import { useBodyScrollLock, useEscapeKey, usePageActivity } from "akanjs/webkit";
import {
  forwardRef,
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { BiX } from "react-icons/bi";
import { prefersReducedMotion } from "../webkit/prefersReducedMotion";
import { animated } from "./animated";
import { buttonRecipe } from "./Button";
import { FieldNamingProvider, noFieldNaming } from "./controlName";
import { keepTabInside, useFocusInside } from "./focusables";
import { OverlayPortalProvider, overlayZ, useOverlayLayerProps, useOverlayPortal } from "./overlayLayer";
import { PressSlot } from "./PressSlot";
import { SheetHandle } from "./SheetHandle";
import { useDismissDrag } from "./useDismissDrag";
import { useKeyboardInset } from "./useKeyboardInset";

interface BottomSheetProps {
  className?: string;
  bodyClassName?: string;
  /** Left out, the sheet opens from its own trigger and handle. */
  open?: boolean;
  /** Called once when the person dismisses the sheet: the backdrop, Escape, a drag down, or the close button. */
  onCancel?: () => void;
  trigger?: ReactNode;
  /** Whole top row of the sheet, replacing the drag handle or the close row. */
  header?: ReactNode;
  /** The grab handle a `half` sheet draws. */
  handle?: ReactNode;
  /** Closes a `full` sheet, inside the default header row. */
  close?: ReactNode;
  children: ReactNode;
  type: "full" | "half";
  /** Names the sheet for a screen reader, which hears no title of its own in it. */
  "aria-label"?: string;
}

export interface BottomSheetRef {
  open: () => void;
  close: () => void;
}

const CloseButton = () => {
  const { l } = usePage();
  return (
    <button
      aria-label={l("base.close")}
      className={buttonRecipe({ variant: "ghost", size: "icon" }, "rounded-full text-foreground/60")}
      type="button"
    >
      <BiX className="text-2xl" />
    </button>
  );
};

// A share of the sheet's own height, not pixels: no height is known on the server, and 100% clears any viewport.
const PARKED = 100;

export const BottomSheet = /* @__PURE__ */ forwardRef<BottomSheetRef, BottomSheetProps>(
  (
    {
      className,
      bodyClassName,
      open,
      onCancel,
      trigger,
      header,
      handle,
      close,
      type = "half",
      children,
      "aria-label": ariaLabel,
    }: BottomSheetProps,
    bottomSheetRef,
  ) => {
    const { l } = usePage();
    const ref = useRef<HTMLDivElement>(null);
    const shown = useRef(false);
    const keyboardInset = useKeyboardInset(ref);
    const portal = useOverlayPortal();
    const overlayLayerProps = useOverlayLayerProps(true);
    //? It portals out of its page, so the `inert` on a page the CSR stack keeps drawn underneath never reaches it.
    const isCurrentPage = usePageActivity() === "current";
    const [root, setRoot] = useState<HTMLDivElement | null>(null);
    const [selfOpen, setSelfOpen] = useState(false);
    const [dismissals, setDismissals] = useState(0);
    const isOpen = open ?? selfOpen;
    const isActive = isOpen && isCurrentPage;

    const [{ y, opacity }, api] = useSpring(() => ({ y: PARKED, opacity: 0 }));

    const show = async () => {
      shown.current = true;
      await Promise.all(api.start({ y: 0, opacity: 1, immediate: prefersReducedMotion(), config: config.default }));
    };
    const hide = async () => {
      // Clamped: an overshoot past the edge would flicker the parked sheet's visibility.
      await Promise.all(
        api.start({
          y: PARKED,
          opacity: 0,
          immediate: prefersReducedMotion(),
          config: { ...config.stiff, velocity: 0, clamp: true },
        }),
      );
    };
    //? The person's dismissal; `open` alone decides what is drawn, so a controlled sheet hides once its parent agrees.
    const dismiss = () => {
      if (open === undefined) setSelfOpen(false);
      else setDismissals((count) => count + 1);
      onCancel?.();
    };

    const { bind, driver } = useDismissDrag({
      threshold: (height) => height / 3,
      heightOf: () => ref.current?.offsetHeight ?? 0,
      onDrag: (y, height) => void api.start({ y: height ? (Math.max(0, y) / height) * PARKED : 0, immediate: true }),
      onRelease: (release) => {
        if (release.dismiss) dismiss();
        else void show();
      },
    });

    useImperativeHandle(bottomSheetRef, () => ({
      open: () => {
        setSelfOpen(true);
        void show();
      },
      close: dismiss,
    }));

    useEscapeKey(isActive, dismiss);
    useBodyScrollLock(isActive);
    useFocusInside(isActive, ref);

    //? `dismissals` re-runs this when a controlled parent keeps `open` through a drag-dismiss, snapping the sheet back.
    useEffect(() => {
      if (isOpen) void show();
      else if (shown.current) void hide();
    }, [isOpen, dismissals]);

    return (
      <>
        {driver}
        {trigger ? <PressSlot onClick={() => setSelfOpen(true)}>{trigger}</PressSlot> : null}
        {portal
          ? createPortal(
              // Sized by nothing, so it catches no click; an overlay opened in the sheet lands here, above the panel.
              <div
                {...overlayLayerProps}
                ref={setRoot}
                className="fixed inset-s-0 top-0"
                style={{ zIndex: overlayZ.modal, visibility: isCurrentPage ? undefined : "hidden" }}
              >
                <animated.div
                  style={{ opacity, pointerEvents: isOpen ? "auto" : "none" }}
                  onClick={dismiss}
                  className="fixed inset-0 bg-black/50 backdrop-blur-sm"
                />
                <animated.div
                  ref={ref}
                  style={{
                    translateY: y.to((value) => `${value}%`),
                    visibility: y.to((value) => (value < PARKED ? "inherit" : "hidden")),
                    ...keyboardInset,
                  }}
                  role={isOpen ? "dialog" : undefined}
                  aria-modal={isOpen || undefined}
                  aria-label={isOpen ? ariaLabel : undefined}
                  tabIndex={-1}
                  onKeyDown={(event: KeyboardEvent<HTMLDivElement>) => keepTabInside(event, ref.current)}
                  className={cn(
                    "fixed inset-s-0 bottom-0 flex w-full flex-col bg-card text-card-foreground focus:outline-hidden",
                    type === "half" && "h-[90dvh] rounded-t-box border-t border-border shadow-2xl",
                    type === "full" &&
                      "h-[100dvh] pt-[max(var(--akan-top-safe-area,0px),env(safe-area-inset-top,0px))]",
                    className,
                  )}
                >
                  <OverlayPortalProvider value={root}>
                    {header ??
                      (type === "half" ? (
                        <SheetHandle {...bind()} className="cursor-grab touch-none py-3">
                          {handle}
                        </SheetHandle>
                      ) : (
                        <div className="flex shrink-0 justify-end p-2">
                          <PressSlot label={l("base.close")} onClick={dismiss}>
                            {close ?? <CloseButton />}
                          </PressSlot>
                        </div>
                      ))}
                    <div
                      className={cn(
                        "scrollbar-thin min-h-0 flex-1 overflow-y-auto px-4 pb-[calc(1rem+max(var(--akan-bottom-safe-area,0px),env(safe-area-inset-bottom,0px)))]",
                        bodyClassName,
                      )}
                    >
                      <FieldNamingProvider value={noFieldNaming}>{children}</FieldNamingProvider>
                    </div>
                  </OverlayPortalProvider>
                </animated.div>
              </div>,
              portal,
            )
          : null}
      </>
    );
  },
);
