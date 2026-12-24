"use client";
import { cn, usePage } from "akanjs/client";
import { type FocusEvent, type MouseEvent, type ReactNode, useState } from "react";
import { AiFillCaretDown, AiOutlineEllipsis } from "react-icons/ai";
import { buttonRecipe } from "./Button";
import { pressableProps } from "./focusables";
import { createOverridable, useUiRecipe } from "./UiOverride";
import { useMenuOverflow } from "./useMenuOverflow";

export interface MenuItem {
  label: ReactNode;
  key: string;
  children?: MenuItem[];
  icon?: ReactNode;
  type?: string;
}

export interface MenuProps {
  className?: string;
  ulClassName?: string;
  liClassName?: string;
  labelClassName?: (isActive: boolean) => string;
  style?: React.CSSProperties;
  selectedKeys?: string[];
  defaultSelectedKeys?: string[];
  mode?: "horizontal" | "inline";
  items: MenuItem[];
  onClick?: (item: MenuItem) => void;
  activeStyle?: string;
  inlineCollapsed?: boolean;
  onMouseOver?: () => void;
  onMouseLeave?: () => void;
  /** Draws one item's body. The row, its click, and any submenu stay the framework's. */
  renderItem?: (item: MenuItem, active: boolean) => ReactNode;
}

/** `onFocus`/`onBlur` for an element that opens on hover: a key's focus opens it, and leaving it for good closes it. */
const hoverByFocus = (open: () => void, close: () => void) => ({
  onFocus: (event: FocusEvent<HTMLElement>) => {
    if (event.target.matches(":focus-visible")) open();
  },
  onBlur: (event: FocusEvent<HTMLElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget)) close();
  },
});

//? The item picked goes away with its submenu, so a key's focus is put on the row that opened it.
const focusRowOnKeyPress = (event: MouseEvent, row: string) => {
  if (event.detail) return;
  const rowEl = event.currentTarget.parentElement?.closest<HTMLElement>(row);
  (rowEl?.matches("[tabindex]") ? rowEl : rowEl?.querySelector<HTMLElement>("[tabindex]"))?.focus();
};

export const DefaultMenu = ({
  items,
  onClick,
  selectedKeys,
  labelClassName,
  defaultSelectedKeys,
  className = "",
  ulClassName = "",
  liClassName,
  style,
  mode = "inline",
  activeStyle = "bordered",
  inlineCollapsed,
  onMouseOver,
  onMouseLeave,
  renderItem,
}: MenuProps) => {
  const [expandedKey, setExpandedKey] = useState<string>();
  const [currentKey, setCurrentKey] = useState<string | null>(defaultSelectedKeys?.[0] ?? null);
  const modeClassName = mode === "horizontal" ? "flex-row " : "bg-muted";
  const { menuRef, LiRefs, overflowMenuItems } = useMenuOverflow(items, mode);

  const subMenuClassName =
    mode === "horizontal"
      ? `fixed bottom-0 flex translate-y-[98%] flex-col rounded-xs border-0 bg-background shadow-lg hover:bg-background`
      : "flex flex-col gap-0 p-0 bg-primary/10 hover:bg-primary/10 overflow-hidden";

  const recipe = useUiRecipe("button") ?? buttonRecipe;
  const subMenuItemClassName =
    mode === "inline"
      ? recipe({ variant: "ghost" }, "m-0 h-full w-full px-2 font-normal text-primary hover:bg-primary/20")
      : recipe({ variant: "ghost" }, "w-full whitespace-nowrap text-center font-normal text-primary duration-300");

  const handleOnClick = (item: MenuItem) => {
    setCurrentKey(item.key);
    if (mode === "inline" && item.children) setExpandedKey(item.key === expandedKey ? undefined : item.key);
    else onClick?.(item);
  };

  const checkIsActive = (key: string) => {
    if (selectedKeys) return selectedKeys.includes(key);
    return key === currentKey;
  };
  return (
    <div
      ref={menuRef}
      id="menu"
      className={cn(mode === "horizontal" ? "w-full shrink overflow-hidden" : "w-fit", className)}
    >
      <ul
        className={cn("flex size-full flex-col flex-nowrap overflow-y-auto p-0", modeClassName, ulClassName)}
        style={{ ...style }}
        onMouseOver={onMouseOver}
        onMouseLeave={onMouseLeave}
      >
        {items
          .filter((item) => !overflowMenuItems.some((overflowItem) => overflowItem.key === item.key))
          .map((item, idx) => {
            const isOverflowItem = overflowMenuItems.some((overflowItem) => overflowItem.key === item.key);
            const overflowClassName = isOverflowItem ? "opacity-50" : "";
            const isActive = checkIsActive(item.key);
            const isExpanded = expandedKey === item.key;
            const expandOnHover = () => {
              if (mode === "horizontal" && !isOverflowItem && item.children && !isExpanded) setExpandedKey(item.key);
            };
            const collapseOnHover = () => {
              if (mode === "horizontal" && !isOverflowItem) setExpandedKey(undefined);
            };
            const rowState = {
              "aria-current": isActive || undefined,
              "aria-expanded": item.children ? isExpanded : undefined,
              "aria-label": inlineCollapsed && typeof item.label === "string" ? item.label : undefined,
            };
            return (
              <li
                ref={(el) => {
                  if (el) LiRefs.current[idx] = el;
                }}
                id={item.key}
                key={item.key}
                className={cn(
                  "relative m-0 duration-200 hover:opacity-70",
                  overflowClassName,
                  liClassName,
                  activeStyle === "active" && isActive && "bg-border",
                  activeStyle === "bordered" && isActive && "border-b-2 border-background",
                )}
                onClick={() => {
                  if (!isOverflowItem) handleOnClick(item);
                }}
                onMouseEnter={expandOnHover}
                onMouseLeave={collapseOnHover}
                {...(mode === "horizontal" && item.children ? hoverByFocus(expandOnHover, collapseOnHover) : null)}
                {...(renderItem ? { ...pressableProps, ...rowState } : null)}
              >
                {renderItem ? (
                  renderItem(item, isActive)
                ) : (
                  <div className="flex h-full justify-between rounded-none" {...pressableProps} {...rowState}>
                    <div className={cn("flex items-center gap-1", labelClassName?.(isActive))}>
                      {item.icon}

                      {!inlineCollapsed && <div className="whitespace-nowrap text-foreground">{item.label}</div>}
                    </div>
                    {item.children && mode === "inline" && (
                      <AiFillCaretDown
                        className={cn("text-xs transition-transform duration-400", isExpanded ? "rotate-180" : "")}
                      />
                    )}
                  </div>
                )}
                {item.children && isExpanded && (
                  <div className={subMenuClassName}>
                    {item.children.map((child) => (
                      <div
                        {...pressableProps}
                        onClick={(e) => {
                          e.stopPropagation();
                          onClick?.(child);
                          focusRowOnKeyPress(e, "li");
                          setExpandedKey(undefined);
                        }}
                        key={child.key}
                        className={subMenuItemClassName}
                      >
                        {child.label}
                      </div>
                    ))}
                  </div>
                )}
              </li>
            );
          })}
        {overflowMenuItems.length > 0 && mode === "horizontal" && (
          <OverflowMenu overflowItems={overflowMenuItems} onClick={onClick} />
        )}
      </ul>
    </div>
  );
};

interface OverflowMenuProps {
  overflowItems: MenuItem[];
  onClick?: (item: MenuItem) => void;
}

const OverflowMenu = ({ overflowItems, onClick }: OverflowMenuProps) => {
  const [isOpen, setIsOpen] = useState(false);
  const [expandedKey, setExpandedKey] = useState<string>();
  const { l } = usePage();
  const recipe = useUiRecipe("button") ?? buttonRecipe;
  const handleMouseEnter = () => {
    setIsOpen(true);
  };
  const handleMouseLeave = () => {
    setIsOpen(false);
  };
  return (
    <li
      className="relative h-full"
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      {...hoverByFocus(handleMouseEnter, handleMouseLeave)}
    >
      <div
        className="flex h-full items-center justify-center rounded-none"
        {...pressableProps}
        aria-label={l("base.more")}
        aria-expanded={isOpen}
        onClick={handleMouseEnter}
      >
        <AiOutlineEllipsis />
      </div>
      {isOpen && (
        <div className="fixed -bottom-0 flex translate-y-[98%] flex-col rounded-xs border-0 bg-background p-2 shadow-lg hover:bg-background">
          {overflowItems.map((item) => (
            <div
              key={item.key}
              {...pressableProps}
              onClick={() => onClick?.(item)}
              {...hoverByFocus(
                () => setExpandedKey(item.children && item.key),
                () => setExpandedKey(undefined),
              )}
              className={recipe({ variant: "ghost" }, "relative whitespace-nowrap font-normal text-primary")}
              onMouseEnter={() => {
                if (item.children && expandedKey !== item.key) setExpandedKey(item.key);
              }}
              onMouseLeave={() => {
                setExpandedKey(undefined);
              }}
            >
              {item.label}
              {item.children && expandedKey === item.key && (
                <div className="absolute top-0 left-0 -translate-x-full bg-background p-4 drop-shadow-sm">
                  {item.children.map((child) => (
                    <div
                      {...pressableProps}
                      onClick={(e) => {
                        e.stopPropagation();
                        onClick?.(child);
                        focusRowOnKeyPress(e, "[tabindex]");
                        setExpandedKey(undefined);
                      }}
                      key={child.key}
                      className={recipe(
                        { variant: "ghost" },
                        "flex items-center justify-center text-center font-normal text-primary",
                      )}
                    >
                      {child.label}
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </li>
  );
};

export const Menu = /* @__PURE__ */ createOverridable("Menu", DefaultMenu);
