"use client";
import { useSpring } from "@react-spring/web";
import { cn, usePage } from "akanjs/client";
import { st } from "akanjs/store";
import { useBodyScrollLock, useEscapeKey } from "akanjs/webkit";
import { type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { AiOutlineClose, AiOutlineMenu } from "react-icons/ai";
import { BiX } from "react-icons/bi";
import { prefersReducedMotion } from "../../webkit/prefersReducedMotion";
import { agentAttrs } from "../agentAttrs";
import { animated } from "../animated";
import { buttonRecipe } from "../Button";
import { keepTabInside, useFocusInside, usePressable } from "../focusables";
import { PressSlot } from "../PressSlot";

const edge = { left: "left-0", right: "right-0" } as const;
const innerBorder = { left: "border-r", right: "border-l" } as const;

export interface SiderProps {
  className?: string;
  bgClassName?: string;
  /** Element that opens the drawer. Defaults to the framework's hamburger button. */
  trigger?: ReactNode;
  /** Whole top row of the drawer, replacing the row the close button sits in. */
  header?: ReactNode;
  /** Element that closes the drawer, inside the default header row. */
  close?: ReactNode;
  children?: ReactNode;
}

export const Sider = ({ className, bgClassName, trigger, header, close, children }: SiderProps) => {
  const { l } = usePage();
  const drawerRef = useRef<HTMLDivElement>(null);
  const [isOpen, setIsOpen] = useState(false);
  const path = st.use.path({ agent: false });
  const openMenu = st
    .tool("openMenu", { taint: "exempt" })
    .desc("Open the side navigation drawer.")
    .exec(() => {
      setIsOpen(true);
    });
  const closeMenu = st
    .tool("closeMenu", { taint: "exempt" })
    .desc("Close the side navigation drawer.")
    .exec(() => {
      setIsOpen(false);
    });
  useEffect(() => {
    setIsOpen(false);
  }, [path]);
  //? An app that hides the drawer on a wide window would leave the page locked under a drawer nobody can close.
  useEffect(() => {
    if (!isOpen) return;
    const closeOnceHidden = () => {
      if (drawerRef.current?.checkVisibility?.() === false) setIsOpen(false);
    };
    window.addEventListener("resize", closeOnceHidden);
    return () => {
      window.removeEventListener("resize", closeOnceHidden);
    };
  }, [isOpen]);
  useEscapeKey(isOpen, () => setIsOpen(false));
  useBodyScrollLock(isOpen);
  useFocusInside(isOpen, drawerRef);
  const motion = { immediate: prefersReducedMotion(), config: { tension: 300, friction: 30 } };
  const siderAnimation = useSpring({ translateX: isOpen ? "0%" : "-100%", ...motion });
  const overlayAnimation = useSpring({ opacity: isOpen ? 1 : 0, ...motion });

  return (
    <>
      <PressSlot label={l("base.openMenu")} onClick={() => void openMenu()} {...agentAttrs(openMenu)}>
        {trigger ?? (
          <button
            aria-label={l("base.openMenu")}
            className={buttonRecipe({ variant: "ghost", size: "icon" })}
            type="button"
          >
            <AiOutlineMenu />
          </button>
        )}
      </PressSlot>

      {isOpen ? (
        <animated.div
          style={overlayAnimation}
          className={cn("fixed inset-0 z-40 bg-black/50 backdrop-blur-sm", bgClassName)}
          onClick={() => {
            setIsOpen(false);
          }}
        />
      ) : null}

      <animated.div
        ref={drawerRef}
        // Off-screen but still mounted, so it stays out of the tab order until it is actually reachable.
        inert={!isOpen}
        role={isOpen ? "dialog" : undefined}
        aria-modal={isOpen || undefined}
        aria-label={isOpen ? l("base.menu") : undefined}
        tabIndex={-1}
        onKeyDown={(event: KeyboardEvent<HTMLDivElement>) => keepTabInside(event, drawerRef.current)}
        className={cn(
          "fixed top-0 z-50 flex h-full w-3/4 flex-col border-border bg-card text-card-foreground shadow-2xl focus:outline-hidden md:w-80",
          edge.left,
          innerBorder.left,
          !isOpen && "pointer-events-none",
          className,
        )}
        style={siderAnimation}
      >
        {header ?? (
          <div className="flex shrink-0 items-center justify-end p-2">
            <PressSlot label={l("base.closeMenu")} onClick={() => void closeMenu()} {...agentAttrs(closeMenu)}>
              {close ?? (
                <button
                  aria-label={l("base.closeMenu")}
                  className={buttonRecipe({ variant: "ghost", size: "icon" }, "rounded-full text-foreground/60")}
                  type="button"
                >
                  <BiX className="text-2xl" />
                </button>
              )}
            </PressSlot>
          </div>
        )}
        <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto px-4 pb-4">{children}</div>
      </animated.div>
    </>
  );
};

export interface LeftSiderProps {
  className?: string;
  children: ReactNode;
  open: boolean;
  width?: number | string;
  /** Element that closes the drawer. `false` draws none. */
  close?: ReactNode | false;
  onCancel: () => void;
}
export const LeftSider = ({ className, children, open, width, close, onCancel }: LeftSiderProps) => {
  const { l } = usePage();
  return (
    <div
      inert={!open}
      className={cn(
        "absolute top-0 border-muted bg-background transition-all duration-150 motion-reduce:transition-none",
        innerBorder.left,
        open ? "translate-x-0" : "translate-x-[-100%]",
        className,
      )}
      style={{ width }}
    >
      {children}
      {close === false ? null : (
        <PressSlot
          label={l("base.close")}
          className="absolute inset-e-0 top-0"
          onClick={() => {
            onCancel();
          }}
        >
          {close ?? (
            <button
              type="button"
              aria-label={l("base.close")}
              className={buttonRecipe({ variant: "ghost", size: "icon" })}
            >
              <BiX />
            </button>
          )}
        </PressSlot>
      )}
    </div>
  );
};

export interface RightSiderProps {
  className?: string;
  children: ReactNode;
  open: boolean;
  title?: ReactNode;
  width?: number | string;
  /** The mark inside the drawer's close control. `false` draws no control. */
  close?: ReactNode | false;
  onCancel: () => void;
}
export const RightSider = ({ className, children, open, title, width, close, onCancel }: RightSiderProps) => {
  const { l } = usePage();
  const closeRef = useRef<HTMLDivElement>(null);
  const pressable = usePressable(closeRef);
  return (
    <div
      inert={!open}
      className={cn(
        "group absolute top-0 overflow-y-auto border-muted bg-background pt-14 transition-all duration-150 motion-reduce:transition-none",
        edge.right,
        innerBorder.right,
        open && "translate-x-0",
        !open && "translate-x-[100%]",
        className,
      )}
      style={{ width }}
    >
      {children}
      <div className="absolute inset-s-4 top-2 flex items-center gap-4 pt-2 text-xl">
        {close === false ? null : (
          <div
            {...pressable}
            aria-label={pressable ? l("base.close") : undefined}
            ref={closeRef}
            className={cn(
              "cursor-pointer border-muted bg-background transition-all duration-150",
              open && "opacity-100",
              !open && "opacity-0",
            )}
            onClick={() => {
              onCancel();
            }}
          >
            {close ?? <AiOutlineClose />}
          </div>
        )}
        {title ? <div className="whitespace-nowrap">{title}</div> : null}
      </div>
    </div>
  );
};
