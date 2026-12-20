"use client";
import { type Handler, useDrag, type UserDragConfig } from "@use-gesture/react";
import { type MouseEvent, useRef } from "react";

type DragConfig = Omit<UserDragConfig, "filterTaps" | "target">;

/**
 * `useDrag` with its `filterTaps`, blocking only the click the drag itself ended in. Alone, the library blocks every
 * click until the element has seen a tap, and again after each drag, so a child that keeps its touches to itself
 * (`stopPropagation`) is never clicked. The press is heard in the capture phase, which such a child cannot stop.
 */
export const useDragWithTaps = (handler: Handler<"drag">, config: DragConfig) => {
  const isDragRef = useRef(false);
  const bind = useDrag(
    (state) => {
      isDragRef.current = !state.tap;
      return handler(state) as unknown;
    },
    { ...config, filterTaps: true },
  );
  return (...args: unknown[]): ReturnType<typeof bind> => {
    const { onClickCapture, ...handlers } = bind(...args);
    return {
      ...handlers,
      onPointerDownCapture: () => {
        isDragRef.current = false;
      },
      onClickCapture: (event: MouseEvent<EventTarget>) => {
        if (isDragRef.current) onClickCapture?.(event);
      },
    };
  };
};
