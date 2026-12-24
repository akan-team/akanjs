"use client";
import { cn, usePage } from "akanjs/client";
import { useBodyScrollLock, useEscapeKey, usePageActivity } from "akanjs/webkit";
import { type ReactNode, useCallback, useContext, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { BiX } from "react-icons/bi";
import { buttonRecipe } from "../Button";
import { FieldNamingProvider, noFieldNaming } from "../controlName";
import { keepTabInside, useOpenedFrom } from "../focusables";
import { OverlayPortalProvider, overlayZ, useOverlayLayerProps, useOverlayPortal } from "../overlayLayer";
import { SheetHandle } from "../SheetHandle";
import { useKeyboardInset } from "../useKeyboardInset";
import { useLeave } from "../useLeave";

import { modalSurfaceOf, type ModalSurfaceProps } from "./modalSurface";
import { DialogContext } from "./Provider";
import { useSheetDrag } from "./useSheetDrag";

//? A screen reader reads a description out whole as the dialog opens, which only suits a few plain words.
const WORKED_IN = "a, button, input, select, textarea, table, ul, ol, h1, h2, h3, h4, [contenteditable], [role]";

interface CloseSlotProps {
  className: string;
  closeButton?: ReactNode | false;
  onClose: () => void;
}
//? The dismissal is on the slot, not on the button inside it, so a replacement needs no wiring: a click on whatever
//? the caller put here bubbles to exactly one handler.
const CloseSlot = ({ className, closeButton, onClose }: CloseSlotProps) => {
  const { l } = usePage();
  if (closeButton === false) return null;
  return (
    <div className={cn("absolute right-3 z-10", className)} onClick={onClose}>
      {closeButton ?? (
        <button
          aria-label={l("base.close")}
          className={buttonRecipe({ variant: "ghost", size: "icon" }, "size-8")}
          type="button"
        >
          <BiX className="text-xl" />
        </button>
      )}
    </div>
  );
};

export interface ModalProps extends ModalSurfaceProps {
  className?: string;
  bodyClassName?: string;
  confirmClose?: boolean;
  /** The dismiss control, drawn in the corner slot that closes the dialog. `false` draws none. */
  closeButton?: ReactNode | false;
  children?: ReactNode;
  onCancel?: () => void;
  /** Names a dialog that draws no title. */
  "aria-label"?: string;
}
export const Modal = ({
  className,
  bodyClassName,
  confirmClose,
  closeButton,
  children,
  onCancel,
  presentation = "dialog",
  placement = "center",
  "aria-label": ariaLabel,
}: ModalProps) => {
  const { open, isHeld, setOpen, registerDismiss, title, action } = useContext(DialogContext);
  const { l } = usePage();
  const ref = useRef<HTMLDivElement>(null);
  const openedFrom = useOpenedFrom(open);
  const titleId = useId();
  const contentId = useId();
  const contentRef = useRef<HTMLDivElement>(null);
  const [isPlain, setIsPlain] = useState(true);
  const overlayLayerProps = useOverlayLayerProps(true);
  const portalElement = useOverlayPortal();
  //? It portals out of its page, so the `inert` on a page the CSR stack keeps drawn underneath never reaches it.
  const isCurrentPage = usePageActivity() === "current";
  const isActive = open && isCurrentPage;
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  const { drawn, leaving } = useLeave(open, ref);
  const surface = modalSurfaceOf(presentation, placement);
  const keyboardInset = useKeyboardInset(ref);
  const isPressFromInside = useRef(false);

  const requestClose = useCallback(() => {
    if (confirmClose && !window.confirm(l("base.confirmClose"))) return false;
    //? A parent that holds the dialog open and hears of the dismissal decides: closed here as well, it could not refuse.
    if (!isHeld || !onCancel) setOpen(false);
    onCancel?.();
    return true;
  }, [confirmClose, isHeld, l, onCancel, setOpen]);

  const { dragY, driver, dragProps } = useSheetDrag({ presentation, placement, leaving, requestClose });

  useBodyScrollLock(isActive);
  useEscapeKey(isActive, requestClose);

  useEffect(() => {
    if (!open || !portalElement) return;
    setIsPlain(!contentRef.current?.querySelector(WORKED_IN));
    if (!ref.current?.contains(document.activeElement)) ref.current?.focus();
    return () => {
      const from = openedFrom.current;
      if (from instanceof HTMLElement && document.contains(from)) from.focus();
    };
  }, [open, portalElement]);

  const latestClose = useRef(requestClose);
  latestClose.current = requestClose;
  useEffect(() => {
    registerDismiss(() => {
      latestClose.current();
    });
    return () => {
      registerDismiss(null);
    };
  }, [registerDismiss]);

  if (!drawn || !portalElement) return null;

  return createPortal(
    <div
      {...overlayLayerProps}
      ref={setRoot}
      data-leaving={leaving ? "" : undefined}
      className={cn(
        "fixed inset-0 flex bg-black/40 transition-[background-color] duration-200 data-leaving:pointer-events-none data-leaving:bg-transparent",
        surface.root,
      )}
      style={{ zIndex: overlayZ.modal, visibility: isCurrentPage ? undefined : "hidden", ...keyboardInset }}
      onPointerDown={(event) => {
        isPressFromInside.current = event.target !== event.currentTarget;
      }}
      onClick={(event) => {
        //? A press that began in the panel and ended out here, as selecting text does, is a click on their common parent.
        if (event.target !== event.currentTarget || isPressFromInside.current) return;
        requestClose();
      }}
    >
      {driver}
      <OverlayPortalProvider value={root}>
        <div
          ref={ref}
          data-leaving={leaving ? "" : undefined}
          // Focused on open so tabbing starts inside, but it is no control, so it draws no focus ring.
          className={cn(
            "relative flex w-full flex-col overflow-hidden bg-card text-card-foreground shadow-lg outline-none",
            surface.panel,
            dragY === 0 && "transition-transform motion-reduce:transition-none",
            className,
          )}
          style={dragY ? { transform: `translateY(${dragY}px)` } : undefined}
          role="dialog"
          aria-modal="true"
          aria-label={ariaLabel}
          aria-labelledby={title && !ariaLabel ? titleId : undefined}
          aria-describedby={isPlain ? contentId : undefined}
          tabIndex={-1}
          onKeyDown={(event) => keepTabInside(event, ref.current)}
        >
          <CloseSlot className={surface.close} closeButton={closeButton} onClose={() => requestClose()} />
          {presentation === "dialog" ? null : (
            <SheetHandle {...dragProps} className={cn("touch-none pt-2", surface.handle)} />
          )}
          {title ? (
            <div
              {...dragProps}
              className={cn(
                "shrink-0 border-b border-border py-3.5 pr-14 pl-5 text-base leading-snug font-semibold",
                presentation !== "dialog" && "touch-none",
              )}
              id={titleId}
            >
              {title}
            </div>
          ) : null}
          <div
            ref={contentRef}
            className={cn("min-h-0 flex-1 overflow-y-auto px-5 py-4", bodyClassName)}
            id={contentId}
          >
            <FieldNamingProvider value={noFieldNaming}>{children}</FieldNamingProvider>
          </div>
          {action ? (
            <div className="flex shrink-0 justify-end gap-2 border-t border-border px-5 py-3">{action}</div>
          ) : null}
        </div>
      </OverlayPortalProvider>
    </div>,
    portalElement,
  );
};
