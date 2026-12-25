"use client";
import { Any } from "akanjs/base";
import { cn } from "akanjs/client";
import { capitalize } from "akanjs/common";
import { st } from "akanjs/store";
import {
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { sharedContext } from "../../client/sharedContext";
import { agentAttrs } from "../agentAttrs";
import { focusablesIn } from "../focusables";
import { Tooltip } from "../Tooltip";

interface TabContextType {
  /** What the ids tying a tab to its panel start with. */
  id: string;
  defaultMenu: string | null;
  menu: string | null;
  setMenu: (value: string | null) => void;
  /** Mounted menu key → disabled. */
  menus: RefObject<Map<string, boolean>>;
  switchTab: (menu: string) => void;
}

const TabContext = /* @__PURE__ */ sharedContext<TabContextType>("tab", {
  id: "",
  defaultMenu: null,
  menu: null,
  setMenu: (value: string | null) => null,
  menus: { current: new Map() },
  switchTab: (menu: string) => null,
});

const idsOf = (id: string, menu: string) => {
  const key = menu.replace(/\s/g, "-");
  return { tabId: `${id}-tab-${key}`, panelId: `${id}-panel-${key}` };
};

export interface ProviderProps {
  className?: string;
  defaultMenu?: string | null;
  /** Names the tab for the in-page agent; omitted, it publishes nothing (two tabs would share a name). */
  namespace?: string;
  children?: ReactNode;
}
export const Provider = ({ className, defaultMenu = null, namespace, children }: ProviderProps) => {
  const id = useId();
  const menus = useRef(new Map<string, boolean>());
  const [menu, setMenu] = useState<string | null>(defaultMenu);
  const suffix = namespace ? capitalize(namespace) : "";
  st.expose(namespace ? `tabsIn${suffix}` : null, Any)
    .desc("The menus this tab offers and the one it shows.")
    // A thunk, not a value: the children fill `menus` after this render, so a value built here is empty.
    .value(() => ({
      current: menu,
      menus: [...menus.current].map(([key, disabled]) => (disabled ? { menu: key, disabled } : { menu: key })),
    }));
  // A call-time guard, not a static `oneOf`: the children fill `menus` after this render.
  const switchTab = st
    .tool(namespace ? `switchTabIn${suffix}` : null, {
      taint: "exempt",
      guard: ({ menu }) => {
        const disabled = menus.current.get(menu as string);
        if (disabled === undefined)
          return `No menu "${String(menu)}" on this tab. It offers: ${[...menus.current.keys()].join(", ")}.`;
        return disabled ? `The menu "${String(menu)}" is disabled.` : true;
      },
    })
    .desc(`Show one menu of the ${namespace ?? ""} tab. Read tabsIn${suffix} for the menus it offers.`)
    .arg("menu", String)
    .exec((next) => {
      setMenu(next);
    });
  return (
    <TabContext.Provider value={{ id, defaultMenu, menu, setMenu, menus, switchTab }}>
      <div data-menu={menu} className={cn(className, "group/tab")}>
        {children}
      </div>
    </TabContext.Provider>
  );
};

export interface MenuProps {
  className?: string;
  activeClassName?: string;
  disabledClassName?: string;
  disabled?: boolean;
  menu: string;
  children: ReactNode;
  scrollToTop?: boolean;
  tooltip?: ReactNode;
}
export const Menu = ({
  className,
  activeClassName = "",
  disabledClassName = "",
  disabled = false,
  menu,
  children,
  scrollToTop,
  tooltip,
}: MenuProps) => {
  const { id, menu: currentMenu, setMenu, menus, switchTab } = useContext(TabContext);
  const { tabId, panelId } = idsOf(id, menu);
  // Before any effect, so a first menu that is off finds the ones after it.
  useLayoutEffect(() => {
    menus.current.set(menu, disabled);
    return () => {
      menus.current.delete(menu);
    };
  }, [menu, disabled]);
  useEffect(() => {
    if (disabled && currentMenu === menu)
      setMenu([...menus.current].find(([key, off]) => key !== menu && !off)?.[0] ?? null);
  }, [disabled]);

  const active = menu === currentMenu;
  return (
    <Tooltip content={tooltip}>
      <button
        id={tabId}
        aria-selected={active}
        aria-controls={active ? panelId : undefined}
        className={cn(
          "rounded-field px-3 py-1.5 text-sm font-medium transition-colors",
          !active && !disabled && "cursor-pointer text-foreground/55 hover:bg-muted/60 hover:text-foreground/80",
          active && "bg-muted text-foreground",
          disabled && "cursor-not-allowed opacity-50",
          className,
          active && activeClassName,
          disabled && disabledClassName,
        )}
        disabled={disabled}
        onClick={() => {
          if (disabled) return;
          switchTab(menu);
          if (scrollToTop) window.scrollTo({ top: 0, behavior: "smooth" });
        }}
        {...agentAttrs(switchTab, menu)}
        role="tab"
        type="button"
      >
        {children}
      </button>
    </Tooltip>
  );
};

export interface MenusProps {
  className?: string;
  "aria-label"?: string;
  children: ReactNode;
}
const walkTabs = (event: KeyboardEvent<HTMLElement>) => {
  const tabs = focusablesIn(event.currentTarget).filter((el) => el.getAttribute("role") === "tab");
  const at = tabs.indexOf(event.target as HTMLElement);
  if (at < 0) return;
  const next = { ArrowRight: (at + 1) % tabs.length, ArrowLeft: at - 1, Home: 0, End: -1 }[event.key];
  if (next === undefined) return;
  event.preventDefault();
  tabs.at(next)?.focus();
};

// A column of a set height would go on beside itself, and a row the app has scroll would no longer.
const ownFlow = /flex-col|overflow-(x-)?(auto|scroll)/;

export const Menus = ({ className, "aria-label": ariaLabel, children }: MenusProps) => (
  <div
    className={cn("inline-flex items-center gap-1", !ownFlow.test(className ?? "") && "flex-wrap", className)}
    role="tablist"
    aria-label={ariaLabel}
    onKeyDown={walkTabs}
  >
    {children}
  </div>
);

export interface PanelProps {
  className?: string;
  menu: string;
  children?: ReactNode;
  loading?: "eager" | "lazy" | "every";
}
export const Panel = ({ className, menu, children, loading = "eager" }: PanelProps) => {
  const { id, menu: currentMenu } = useContext(TabContext);
  const { tabId, panelId } = idsOf(id, menu);
  const isShown = currentMenu === menu;
  const [loaded, setLoaded] = useState(isShown);
  const isMounted = loading === "eager" || isShown || (loading === "lazy" && loaded);
  useEffect(() => {
    setLoaded(isMounted);
  }, [isMounted]);

  return isMounted ? (
    <div role="tabpanel" id={panelId} aria-labelledby={tabId} className={cn(className, !isShown && "hidden")}>
      {children}
    </div>
  ) : null;
};
