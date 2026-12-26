"use client";
import { SpringValue, useSpringValue } from "@react-spring/web";
import { cn } from "akanjs/client";
import { capitalize } from "akanjs/common";
import { st } from "akanjs/store";
import { type ReactNode, useContext, useEffect, useRef, useState } from "react";
import { sharedContext } from "../client/sharedContext";
import { prefersReducedMotion } from "../webkit/prefersReducedMotion";
import { useDragWithTaps } from "../webkit/useDragWithTaps";
import { animated } from "./animated";
import { usePressable } from "./focusables";

interface ScreenNavigatorContextType {
  bind: (...args: any[]) => any;
  menus: string[];
  currentMenu: string;
  setMenu: (menu: string) => void;
  /** Percent of the track's own width, so a turned phone keeps the screen it was on. */
  xValue: SpringValue<number>;
  onClickMenu: (menu: string) => void;
}

const ScreenNavigatorContext = /* @__PURE__ */ sharedContext<ScreenNavigatorContextType>("screenNavigator", {
  bind: () => ({}),
  xValue: new SpringValue(0),
  setMenu: null as unknown as (menu: string) => void,
  onClickMenu: null as unknown as (menu: string) => void,
  currentMenu: "",
  menus: [],
});

const SCREEN_ATTR = "data-akan-screen";

interface ScreenNavigatorProps {
  children: React.ReactNode;
  setMenu?: (menu: string) => void;
  menus: string[];
  /** Names this navigator for the in-page agent; without it it publishes nothing. */
  namespace?: string;
}

export const ScreenNavigator = ({ children, setMenu = () => {}, menus, namespace }: ScreenNavigatorProps) => {
  const [currentMenu, setCurrentMenu] = useState(menus[0]);
  const xValue = useSpringValue(0, { config: { clamp: true } });
  const ref = useRef<HTMLDivElement>(null);

  const slideTo = (x: number) => void xValue.start({ to: x, immediate: prefersReducedMotion() });

  //? Focus inside a screen off to the side scrolls the clipped frame between two screens.
  useEffect(() => {
    const shown = Math.max(menus.indexOf(currentMenu), 0);
    const screens = [...(ref.current?.children ?? [])].filter((child) => child.hasAttribute(SCREEN_ATTR));
    for (const [index, screen] of screens.entries()) screen.toggleAttribute("inert", index !== shown);
  });

  const bind = useDragWithTaps(
    ({ last, offset: [offsetPx], direction: [dx] }) => {
      const trackWidth = ref.current?.clientWidth;
      if (!trackWidth) return;
      const x = (offsetPx / trackWidth) * 100;
      const screenWidth = 100 / menus.length;
      if (x > 0 || x < -screenWidth * (menus.length - 1)) return;
      const left = Math.min(Math.floor(-x / screenWidth), menus.length - 2);
      const leftX = -left * screenWidth;
      const rightX = -(left + 1) * screenWidth;
      const midX = (leftX + rightX) / 2;
      if (dx < 1) {
        if (x > midX) {
          slideTo(x);
        } else {
          slideTo(rightX);
          setCurrentMenu(menus[left + 1]);
          setMenu(menus[left + 1]);
        }
        if (last && x > midX) {
          slideTo(leftX);
        }
      } else {
        if (x > midX) {
          slideTo(leftX);
          setCurrentMenu(menus[left]);
          setMenu(menus[left]);
        } else {
          slideTo(x);
        }
        if (last && x < midX) {
          slideTo(rightX);
        }
      }
    },
    { axis: "x", threshold: 10, from: () => [(xValue.get() / 100) * (ref.current?.clientWidth ?? 0), 0] },
  );

  const onClickMenu = (menu: string) => {
    const index = menus.indexOf(menu);
    if (index < 0) return;
    slideTo((-100 * index) / menus.length);
    setMenu(menu);
    setCurrentMenu(menu);
  };

  const suffix = namespace ? capitalize(namespace) : "";
  st.expose(namespace ? `screenIn${suffix}` : null, String)
    .desc("The screen this navigator is showing.")
    .value(currentMenu);
  st.tool(namespace ? `goToScreenIn${suffix}` : null, { taint: "exempt" })
    .desc(`Slide the ${namespace ?? ""} navigator to one screen.`)
    .arg("screen", String, { oneOf: menus })
    .exec(onClickMenu);

  return (
    <ScreenNavigatorContext.Provider value={{ bind, xValue, onClickMenu, menus, currentMenu, setMenu }}>
      <div className="h-full w-full overflow-hidden">
        <animated.div
          {...bind()}
          className="flex h-full"
          style={{ x: xValue.to((x) => `${x}%`), width: `${menus.length * 100}%` }}
          ref={ref}
        >
          {children}
        </animated.div>
      </div>
    </ScreenNavigatorContext.Provider>
  );
};

const NavbarItem = ({ menu, children, className }: { menu: string; children: ReactNode; className?: string }) => {
  const { onClickMenu, currentMenu } = useContext(ScreenNavigatorContext);
  const ref = useRef<HTMLDivElement>(null);
  const pressable = usePressable(ref);
  return (
    <div
      {...pressable}
      ref={ref}
      aria-current={pressable && currentMenu === menu ? "true" : undefined}
      className={cn(className, currentMenu === menu ? "opacity-100" : "opacity-40")}
      onClick={() => {
        onClickMenu(menu);
      }}
    >
      {children}
    </div>
  );
};
ScreenNavigator.NavbarItem = NavbarItem;

const Screen = ({ children }: { children: React.ReactNode }) => {
  const { menus } = useContext(ScreenNavigatorContext);
  return (
    <div
      {...{ [SCREEN_ATTR]: "" }}
      className="h-full overflow-scroll"
      style={{ touchAction: "pan-y", width: `${100 / menus.length}%` }}
    >
      {children}
    </div>
  );
};
ScreenNavigator.Screen = Screen;
