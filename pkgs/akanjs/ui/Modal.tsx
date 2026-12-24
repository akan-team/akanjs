"use client";

import type { ReactNode } from "react";

import { Dialog } from "./Dialog";
import type { ModalSurfaceProps } from "./Dialog/modalSurface";
import { createOverridable } from "./UiOverride";

export interface ModalProps extends ModalSurfaceProps {
  className?: string;
  trigger?: ReactNode;
  title?: string | ReactNode;
  action?: ReactNode;
  /** The dismiss control. `false` draws none. */
  closeButton?: ReactNode | false;
  open?: boolean;
  onCancel?: () => void;
  bodyClassName?: string;
  children?: ReactNode;
  confirmClose?: boolean;
  /** Names a modal that draws no title. */
  "aria-label"?: string;
}

export const DefaultModal = ({
  className,
  trigger,
  title,
  action,
  closeButton,
  open,
  onCancel,
  bodyClassName,
  children,
  confirmClose = false,
  presentation,
  placement,
  "aria-label": ariaLabel,
}: ModalProps) => {
  return (
    <Dialog open={open}>
      {trigger ? <Dialog.Trigger>{trigger}</Dialog.Trigger> : null}
      <Dialog.Modal
        className={className}
        onCancel={onCancel}
        bodyClassName={bodyClassName}
        confirmClose={confirmClose}
        closeButton={closeButton}
        aria-label={ariaLabel}
        presentation={presentation}
        placement={placement}
      >
        {title ? <Dialog.Title>{title}</Dialog.Title> : null}
        <Dialog.Content>{children}</Dialog.Content>
        {action ? <Dialog.Action>{action}</Dialog.Action> : null}
      </Dialog.Modal>
    </Dialog>
  );
};

export const Modal = /* @__PURE__ */ createOverridable("Modal", DefaultModal);
