"use client";
import { config, useSprings } from "@react-spring/web";
import { useGesture } from "@use-gesture/react";
import { cn, usePage } from "akanjs/client";
import { clamp } from "akanjs/common";
import { useFieldTool } from "akanjs/store";
import { type Key, type KeyboardEvent, type ReactElement, type ReactNode, useContext, useRef, useState } from "react";
import { BiTrash } from "react-icons/bi";
import { MdDragIndicator } from "react-icons/md";
import { sharedContext } from "../client/sharedContext";
import { prefersReducedMotion } from "../webkit/prefersReducedMotion";
import { agentAttrs } from "./agentAttrs";
import { animated } from "./animated";
import { buttonRecipe } from "./Button";
import { useUiRecipe } from "./UiOverride";

const swap = (arr: number[], from: number, to: number): number[] => {
  const result = [...arr];
  const [item] = result.splice(from, 1);
  result.splice(to, 0, item);
  return result;
};

interface DragListContextType<V> {
  bind: (...args: any[]) => any;
  /** Leaves the browser a scroll across the way the list is dragged, and nothing else. */
  touchClass: string;
  /** What a handle or a remove button calls the item: its text, else its place in the list. */
  name: string;
  onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
  onRemove: (value: V) => void;
}
const dragListContext = /* @__PURE__ */ sharedContext<DragListContextType<any>>(
  "dragList",
  {} as unknown as DragListContextType<any>,
);
const useDragList = () => useContext(dragListContext);

const HANDLE_ATTR = "data-akan-drag-handle";
const stepKeys = { vertical: ["ArrowUp", "ArrowDown"], horizontal: ["ArrowLeft", "ArrowRight"] };

interface DragListProps<V> {
  className?: string;
  mode?: "horizontal" | "vertical";
  children: ReactElement[];
  onChange: (value: V[], draggedValue: V, info: { originalIdx: number; newIdx: number; idxChanged: boolean }) => void;
  onRemove: (value: V, idx: number) => void;
}
const DragList = <V,>({ className, mode = "vertical", children, onChange, onRemove }: DragListProps<V>) => {
  // Publishes the setter like any form control, plus `move<Field>On<Model>`; a generated setter ignores the extra
  // drag arguments.
  useFieldTool(onChange, { sortable: true });
  const { l } = usePage();
  const [movedText, setMovedText] = useState("");
  const refs = useRef<(HTMLDivElement | null)[]>([]);
  const order = useRef(children.map((_, index) => index));
  const clientLengths = useRef(children.map((_, index) => 0));
  const centerLengths = useRef(children.map((_, index) => 0));
  const accLengths = useRef(children.map((_, index) => 0));
  const draggedKey = useRef<Key | null>(null);
  const [springs, api] = useSprings<{
    movement: number;
    scale: number;
    zIndex: number;
    shadow: number;
  }>(
    children.length,
    fn(
      order.current,
      new Array(children.length).fill(0) as number[],
      new Array(children.length).fill(0) as number[],
      children.length,
    ) as any,
  ); // Create springs, each corresponds to an item, controlling its transform, scale, etc.
  const valueOf = (idx: number) => (children[idx].props as { value: V }).value;
  const nameOf = (idx: number) => {
    const value: unknown = valueOf(idx);
    return (typeof value === "string" && value) || typeof value === "number" ? String(value) : String(idx + 1);
  };
  const moveByKey = (event: KeyboardEvent<HTMLElement>, from: number) => {
    const [back, forth] = stepKeys[mode];
    const step = event.key === back ? -1 : event.key === forth ? 1 : 0;
    if (!step || event.target !== event.currentTarget) return;
    event.preventDefault();
    const to = from + step;
    if (to < 0 || to >= children.length) return;
    onChange(swap([...children.keys()], from, to).map(valueOf), valueOf(from), {
      originalIdx: from,
      newIdx: to,
      idxChanged: true,
    });
    setMovedText(l("base.itemMoved", { position: to + 1, total: children.length }));
    // The rows trade places on the next render, and focus belongs to the row that moved.
    requestAnimationFrame(() => refs.current[to]?.querySelector<HTMLElement>(`[${HANDLE_ATTR}]`)?.focus());
  };
  const measure = () => {
    order.current = children.map((_, index) => index);
    clientLengths.current = children.map((_, index) => {
      const ref = refs.current[index];
      return mode === "vertical" ? (ref?.clientHeight ?? 0) : (ref?.clientWidth ?? 0);
    });
    centerLengths.current = clientLengths.current.map(
      (length, idx) => clientLengths.current.slice(0, idx).reduce((acc, cur) => acc + cur, 0) + length / 2,
    );
    accLengths.current = clientLengths.current.map((length, idx) =>
      clientLengths.current.slice(0, idx).reduce((acc, cur) => acc + cur, 0),
    );
  };
  const bind = useGesture(
    {
      onDragStart: ({ args: [originalIndex] }) => {
        measure();
        draggedKey.current = children[originalIndex as number]?.key ?? null;
      },
      onDrag: ({ event, args: [originalIndex], active, movement: [x, y] }) => {
        const originIdx = originalIndex as number;
        //? The list can change under the finger, as when another person adds a row or removes this one.
        if (children.length !== order.current.length) measure();
        const isGone = originIdx >= children.length || children[originIdx].key !== draggedKey.current;
        //? The browser took the finger away, for a scroll or a gesture of the system's: nobody let go of the row there.
        if (isGone || event.type === "pointercancel") {
          void api.start(fn(order.current, clientLengths.current, clientLengths.current, children.length));
          return;
        }
        const movement = mode === "vertical" ? y : x;
        const dragLength = centerLengths.current[originIdx] + movement;
        const centerIdx = accLengths.current.findIndex(
          (length, idx) => dragLength < accLengths.current[idx + 1] || idx === centerLengths.current.length - 1,
        );
        const curRow = clamp(centerIdx, 0, children.length - 1);
        const newOrder = (swap as (...args: any[]) => number[])(order.current, originIdx, curRow);
        const newClientHeights = (swap as (...args: any[]) => number[])([...clientLengths.current], originIdx, curRow);
        void api.start(
          fn(newOrder, clientLengths.current, newClientHeights, children.length, active, originIdx, movement),
        ); // Feed springs new style data, they'll animate the view without causing a single render
        if (!active) {
          const draggedValue = valueOf(originIdx);
          void api.start(
            fn(
              order.current,
              clientLengths.current,
              newClientHeights,
              children.length,
              active,
              originIdx,
              movement,
              true,
            ),
          );
          onChange(
            children.map((_, index) => valueOf(newOrder[index])),
            draggedValue,
            { originalIdx: originIdx, newIdx: curRow, idxChanged: originalIndex !== curRow },
          );
        }
      },
      //? The library's own arrow keys drag by pixels, which never carries a row past its neighbour.
    },
    { drag: { pointer: { keys: false } } },
  );

  return (
    <div {...agentAttrs(onChange)} className={cn("isolate flex gap-0", mode === "vertical" && "flex-col", className)}>
      {springs.map(({ zIndex, shadow, movement, scale }, i) => (
        <animated.div
          ref={(el: HTMLDivElement | null) => {
            refs.current[i] = el;
          }}
          key={i}
          style={{
            zIndex,
            // A theme-neutral lift shadow computed per spring frame, so it cannot be a token.
            boxShadow: shadow.to((s) => `rgba(0, 0, 0, 0.15) 0px ${s}px ${2 * s}px 0px`),
            scale,
            ...(mode === "vertical" ? { y: movement } : { x: movement }),
          }}
        >
          <dragListContext.Provider
            value={{
              bind: () => bind(i),
              touchClass: mode === "vertical" ? "touch-none" : "touch-pan-y",
              name: nameOf(i),
              onKeyDown: (event) => moveByKey(event, i),
              onRemove: () => {
                onRemove(valueOf(i), i);
              },
            }}
          >
            {children[i]}
          </dragListContext.Provider>
        </animated.div>
      ))}
      <span aria-live="polite" className="sr-only">
        {movedText}
      </span>
    </div>
  );
};

interface Cursor {
  className?: string;
  children: ReactNode;
}
DragList.Cursor = ({ className, children }: Cursor) => {
  const { l } = usePage();
  const { bind, touchClass, name, onKeyDown } = useDragList();
  return (
    <div
      {...{ [HANDLE_ATTR]: "" }}
      role="button"
      tabIndex={0}
      aria-label={l("base.moveItem", { name })}
      className={cn(
        "cursor-grab duration-200 hover:scale-[1.01] hover:opacity-70 hover:shadow-xl",
        touchClass,
        className,
      )}
      {...bind()}
      onKeyDown={onKeyDown}
    >
      {children}
    </div>
  );
};

interface ItemProps {
  value: any;
  children: ReactNode;
  className?: string;
  cursorClassName?: string;
  cursor?: boolean;
  removable?: boolean;
  removeClassName?: string;
}
const Item = ({
  value,
  children,
  className,
  cursorClassName,
  cursor = false,
  removable = false,
  removeClassName,
}: ItemProps) => {
  const { l } = usePage();
  const { name, onRemove } = useDragList();
  const recipe = useUiRecipe("button") ?? buttonRecipe;
  return (
    <div className={cn("flex w-full items-center gap-2", className)}>
      {cursor ? (
        <DraggableList.Cursor className={cursorClassName}>
          <MdDragIndicator className="text-xl" />
        </DraggableList.Cursor>
      ) : null}
      {children}
      {removable && (
        <button
          type="button"
          aria-label={l("base.removeItem", { name })}
          className={recipe({ variant: "outline", size: "xs" }, [
            "size-6 border-destructive p-0 text-destructive hover:bg-destructive hover:text-destructive-foreground",
            removeClassName,
          ])}
          onClick={() => {
            onRemove(value);
          }}
        >
          <BiTrash />
        </button>
      )}
    </div>
  );
};
DragList.Item = Item;

const fn =
  (
    order: number[],
    heights: number[],
    newHeights: number[],
    total: number,
    active = false,
    originalIndex = 0,
    movement = 0,
    finished = false,
  ) =>
  (index: number) => {
    return active && index === originalIndex
      ? {
          movement,
          scale: 1.01,
          zIndex: total + 1,
          immediate: (key: string) => key === "zIndex",
          config: (key: string) => (key === "y" ? config.stiff : config.default),
        }
      : {
          movement:
            index === originalIndex
              ? newHeights.slice(0, order.indexOf(index)).reduce((a, b) => a + b, 0) -
                heights.slice(0, index).reduce((a, b) => a + b, 0)
              : order.indexOf(index) === index
                ? 0
                : order.indexOf(index) > index
                  ? heights[originalIndex]
                  : -heights[originalIndex],
          scale: 1,
          zIndex: total - index,
          shadow: 0,
          immediate: finished || prefersReducedMotion(),
        };
  };
export const DraggableList = DragList;
