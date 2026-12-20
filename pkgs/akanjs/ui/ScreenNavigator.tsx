"use client";
import { SpringValue, useSpringValue } from "@react-spring/web";
import { cn } from "akanjs/client";
import { capitalize } from "akanjs/common";
import { st } from "akanjs/store";
import { type ReactNode, useContext, useEffect, useRef, useState } from "react";
import { sharedContext } from "../client/sharedContext";
import { useDragWithTaps } from "../webkit/useDragWithTaps";
import { animated } from "./animated";

interface ScreenNavigatorContextType {
  bind: (...args: any[]) => any;
  menus: string[];
  currentMenu: string;
  setMenu: (menu: string) => void;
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

  useEffect(() => {
    if (!ref.current) return;
    const screenWidth = ref.current.clientWidth / menus.length;
    xValue.set(-Math.max(menus.indexOf(currentMenu), 0) * screenWidth);
  }, []);

  const bind = useDragWithTaps(
    ({ last, offset: [x], direction: [dx] }) => {
      if (!ref.current) return;
      const screenWidth = ref.current.clientWidth / menus.length;
      if (x > 0 || x < -screenWidth * (menus.length - 1)) return;
      const left = Math.min(Math.floor(-x / screenWidth), menus.length - 2);
      const leftX = -left * screenWidth;
      const rightX = -(left + 1) * screenWidth;
      const midX = (leftX + rightX) / 2;
      if (dx < 1) {
        if (x > midX) {
          void xValue.start(x);
        } else {
          void xValue.start(rightX);
          setCurrentMenu(menus[left + 1]);
          setMenu(menus[left + 1]);
        }
        if (last && x > midX) {
          void xValue.start(leftX);
        }
      } else {
        if (x > midX) {
          void xValue.start(leftX);
          setCurrentMenu(menus[left]);
          setMenu(menus[left]);
        } else {
          void xValue.start(x);
        }
        if (last && x < midX) {
          void xValue.start(rightX);
        }
      }
    },
    { axis: "x", threshold: 10 },
  );

  const onClickMenu = (menu: string) => {
    if (!ref.current) return;
    const index = menus.indexOf(menu);
    if (index < 0) return;
    void xValue.start(-index * (ref.current.clientWidth / menus.length));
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
          style={{ x: xValue, width: `${menus.length * 100}%` }}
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
  return (
    <div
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
    <div className="h-full overflow-scroll" style={{ touchAction: "pan-y", width: `${100 / menus.length}%` }}>
      {children}
    </div>
  );
};
ScreenNavigator.Screen = Screen;
