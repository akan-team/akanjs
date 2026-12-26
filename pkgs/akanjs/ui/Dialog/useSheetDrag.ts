"use client";
import { useEffect, useState } from "react";
import { useDismissDrag } from "../useDismissDrag";
import { isSheetNow, type ModalSurfaceProps } from "./modalSurface";

//? A distance, not a share of the panel as a bottom sheet takes: a share of a full-screen sheet is most of the screen.
const DISMISS_DRAG_PX = 120;

interface UseSheetDragOptions extends Required<ModalSurfaceProps> {
  leaving: boolean;
  /** Answers false when the person chose to stay. */
  requestClose: () => boolean;
}

export const useSheetDrag = ({ presentation, placement, leaving, requestClose }: UseSheetDragOptions) => {
  const [dragY, setDragY] = useState(0);
  const [dismissals, setDismissals] = useState(0);
  const dismissDrag = useDismissDrag({
    threshold: () => DISMISS_DRAG_PX,
    flickSpeed: 0.5,
    enabled: () => isSheetNow(presentation, placement),
    onDrag: (y) => setDragY(Math.max(0, y)),
    //? A dismissing drag keeps its offset, so the leave animation carries the panel on from where the finger let go.
    onRelease: ({ dismiss }) => {
      if (dismiss && requestClose()) setDismissals((count) => count + 1);
      else setDragY(0);
    },
    gesture: { axis: "y", filterTaps: true },
  });
  //? `dismissals` re-runs this when a parent keeps the modal open through a dismissing drag, putting the panel back.
  useEffect(() => {
    if (!leaving) setDragY(0);
  }, [leaving, dismissals]);
  return { dragY, driver: dismissDrag.driver, dragProps: presentation === "dialog" ? {} : dismissDrag.bind() };
};
