"use client";
import { usePage } from "@libs/util/client";
import { desktopPlatform } from "akanjs/client";
import { Copy, Dropdown } from "akanjs/ui";
import {
  Fragment,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  type TouchEvent,
  useEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { BiCopy, BiLinkExternal } from "react-icons/bi";
import { useNewWindow } from "../webkit/useNewWindow";
import { WebLink } from "../webkit/webLink";
import { menuItemClass } from "./Recipe";

export const contextMenuItemClass = menuItemClass;

const holdMs = 480;
const holdSlopPx = 10;
const liftMs = 600;
const liftEvents = ["mousedown", "mouseup", "click"] as const;
const claimedPresses = new WeakSet<Event>();

//? A finger lifted off a hold still gets mousedown and click on some WebViews; the menu sits under the finger, so they closed it or pressed its first item.
const swallowLift = () => {
  const swallow = (event: Event) => {
    event.preventDefault();
    event.stopPropagation();
  };
  const release = () => {
    clearTimeout(timer);
    for (const name of liftEvents) window.removeEventListener(name, swallow, true);
    window.removeEventListener("pointerdown", release, true);
  };
  for (const name of liftEvents) window.addEventListener(name, swallow, true);
  window.addEventListener("pointerdown", release, true);
  const timer = setTimeout(release, liftMs);
};

const boxOf = (node: HTMLElement | null): HTMLElement | null =>
  node && getComputedStyle(node).display === "contents" ? boxOf(node.parentElement) : node;

interface ContextMenuTarget {
  seq: number;
  id: string;
  href: string | null;
  x: number;
  y: number;
}

interface ContextMenuProps {
  /** The data attribute each row carries its id in, such as `data-channel-id`. */
  attr: string;
  /** The right-clicked row's own items. Open in a new tab and copy link follow whenever the row holds a link. */
  renderMenu?: (id: string) => ReactNode;
  hasLinkItems?: boolean;
  /** A touch held on a row opens the same menu at the finger; iOS raises no contextmenu for it. */
  canHold?: boolean;
  onHold?: (id: string, row: Element) => void;
  dropdownClassName?: string;
  children: ReactNode;
}
export const ContextMenu = ({
  attr,
  renderMenu,
  hasLinkItems = true,
  canHold = false,
  onHold,
  dropdownClassName,
  children,
}: ContextMenuProps) => {
  const { l } = usePage();
  const { openInNewWindow } = useNewWindow();
  const [target, setTarget] = useState<ContextMenuTarget | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const holdRef = useRef<{ timer: ReturnType<typeof setTimeout>; x: number; y: number } | null>(null);
  const isHeldRef = useRef(false);
  const isPinnedRef = useRef(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const stopHold = () => {
    if (holdRef.current) clearTimeout(holdRef.current.timer);
    holdRef.current = null;
  };
  useEffect(() => stopHold, []);
  //? The held finger stays on its row, and its next move scrolls the list under the menu unless touchmove is cancelled; a display: contents box draws no listener region for iOS or Chrome, so the listener sits on the first ancestor with a box.
  useEffect(() => {
    const host = boxOf(wrapRef.current);
    if (!canHold || !host) return;
    const onTouchMove = (event: Event) => {
      if (isPinnedRef.current && event.cancelable) event.preventDefault();
    };
    const unpin = () => {
      isPinnedRef.current = false;
    };
    host.addEventListener("touchmove", onTouchMove, { passive: false });
    window.addEventListener("touchend", unpin, true);
    window.addEventListener("touchcancel", unpin, true);
    return () => {
      host.removeEventListener("touchmove", onTouchMove);
      window.removeEventListener("touchend", unpin, true);
      window.removeEventListener("touchcancel", unpin, true);
    };
  }, [canHold]);
  // `Dropdown` has no open prop and positions against its trigger, so a zero-size trigger at the pointer is clicked.
  useEffect(() => {
    if (target) triggerRef.current?.click();
  }, [target]);
  // `Dropdown` closes on an outside press or an item click, never on Escape.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const trigger = triggerRef.current;
      const isOpen = trigger?.getAttribute("aria-expanded") === "true";
      if (event.key !== "Escape" || event.defaultPrevented || !trigger || !isOpen) return;
      event.preventDefault();
      trigger.click();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);
  const rowIn = (container: Element, node: EventTarget) => {
    const row = node instanceof Element ? node.closest(`[${attr}]`) : null;
    return row && container.contains(row) ? row : null;
  };
  const openOn = (row: Element, x: number, y: number, isKeyboard: boolean) => {
    const id = row.getAttribute(attr);
    if (!id) return;
    //? Inside the app shell akanjs's Link carries its path in data-href and its <a> has no href.
    const inner = row.matches("a[href], a[data-href]") ? row : row.querySelector("a[href], a[data-href]");
    const link = inner?.closest(`[${attr}]`) === row ? inner : null;
    const rect = row.getBoundingClientRect();
    setTarget((last) => ({
      seq: (last?.seq ?? 0) + 1,
      id,
      href:
        link instanceof HTMLAnchorElement
          ? link.href || new URL(link.dataset.href ?? "", window.location.href).href
          : null,
      x: isKeyboard ? rect.left : x,
      y: isKeyboard ? rect.bottom : y,
    }));
  };
  const holdOn = (row: Element, x: number, y: number) => {
    isHeldRef.current = true;
    isPinnedRef.current = true;
    window.getSelection()?.removeAllRanges();
    const id = row.getAttribute(attr);
    if (onHold && id) onHold(id, row);
    else openOn(row, x, y, false);
  };
  const openAt = (event: MouseEvent<HTMLDivElement>) => {
    // A nested list with a menu of its own has already claimed the event.
    if (event.nativeEvent.defaultPrevented) return;
    const row = rowIn(event.currentTarget, event.target);
    if (!row) return;
    event.preventDefault();
    //? Android raises contextmenu on a held touch too, before or after the hold's own timer: one menu either way.
    if (isHeldRef.current) return;
    if (holdRef.current) {
      stopHold();
      holdOn(row, event.clientX, event.clientY);
      return;
    }
    // The context-menu key fires at (0, 0); open under the row instead of the screen's corner.
    openOn(row, event.clientX, event.clientY, event.clientX === 0 && event.clientY === 0);
  };
  const holdHandlers = canHold
    ? {
        onPointerDown: (event: PointerEvent<HTMLDivElement>) => {
          isHeldRef.current = false;
          isPinnedRef.current = false;
          stopHold();
          const row = event.pointerType === "mouse" ? null : rowIn(event.currentTarget, event.target);
          if (!row || claimedPresses.has(event.nativeEvent)) return;
          claimedPresses.add(event.nativeEvent);
          const { clientX: x, clientY: y } = event;
          const timer = setTimeout(() => {
            holdRef.current = null;
            holdOn(row, x, y);
          }, holdMs);
          holdRef.current = { timer, x, y };
        },
        onPointerMove: (event: PointerEvent<HTMLDivElement>) => {
          const hold = holdRef.current;
          if (hold && Math.hypot(event.clientX - hold.x, event.clientY - hold.y) > holdSlopPx) stopHold();
        },
        onPointerUp: () => {
          stopHold();
          if (isHeldRef.current) swallowLift();
        },
        onPointerCancel: stopHold,
        // The lift that ends a hold would follow the row's link; stopping it at touchend keeps the click from being made.
        onTouchEnd: (event: TouchEvent<HTMLDivElement>) => {
          if (isHeldRef.current && rowIn(event.currentTarget, event.target)) event.preventDefault();
        },
        onClickCapture: (event: MouseEvent<HTMLDivElement>) => {
          if (!isHeldRef.current || !rowIn(event.currentTarget, event.target)) return;
          isHeldRef.current = false;
          event.preventDefault();
          event.stopPropagation();
        },
      }
    : {};
  return (
    <div ref={wrapRef} className="contents" onContextMenu={openAt} {...holdHandlers}>
      {children}
      {/* A glass or transformed ancestor would pin a fixed child to itself, so the pointer's anchor lives on the body. */}
      {target
        ? createPortal(
            <span className="pointer-events-none fixed size-0" style={{ left: target.x, top: target.y }}>
              <Dropdown
                className="block size-0"
                dropdownClassName={dropdownClassName}
                align="start"
                trigger={<button ref={triggerRef} type="button" tabIndex={-1} aria-hidden className="block size-0" />}
                content={
                  target ? (
                    <>
                      {/* `Dropdown` keeps its content mounted while closed, so a fresh key per opening drops a half-done confirm. */}
                      <Fragment key={target.seq}>{renderMenu?.(target.id)}</Fragment>
                      {hasLinkItems && target.href ? (
                        <>
                          <li className="grid">
                            <button
                              type="button"
                              className={contextMenuItemClass}
                              onClick={() => void openInNewWindow(target.href ?? "")}
                            >
                              <BiLinkExternal />{" "}
                              {desktopPlatform()
                                ? l.trans({ en: "Open in new window", ko: "새 창에서 열기" })
                                : l.trans({ en: "Open in new tab", ko: "새 탭에서 열기" })}
                            </button>
                          </li>
                          <li className="grid">
                            <Copy text={WebLink.of(target.href)}>
                              <button type="button" className={contextMenuItemClass}>
                                <BiCopy /> {l.trans({ en: "Copy link", ko: "링크 복사" })}
                              </button>
                            </Copy>
                          </li>
                        </>
                      ) : null}
                    </>
                  ) : null
                }
              />
            </span>,
            document.body,
          )
        : null}
    </div>
  );
};
