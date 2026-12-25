"use client";
import { Admin, type cnst, st, usePage } from "@libs/shared/client";
import { cn, type DataMenuItem } from "akanjs/client";
import { Link } from "akanjs/ui";
import { type ComponentType, type ReactNode, useEffect, useRef } from "react";

interface AdministratorProps {
  pageMenus: { key: string; title: string; menus: DataMenuItem[] | DataMenuItem }[];
  password?: boolean;
  ssoTypes?: cnst.SsoType["value"][];
  logo?: ReactNode;
  footer?: ReactNode;
  toolMenuExtra?: ReactNode;
  themes?: string[];
}

interface TopNavProps {
  pageMenus: AdministratorProps["pageMenus"];
  activeKey: string;
}
const TopNav = ({ pageMenus, activeKey }: TopNavProps) => {
  const navRef = useRef<HTMLElement>(null);
  useEffect(() => {
    navRef.current?.querySelector("[aria-current]")?.scrollIntoView({ block: "nearest", inline: "center" });
  }, [activeKey]);
  return (
    <nav
      ref={navRef}
      className="flex min-w-0 items-center gap-1 overflow-x-auto rounded-full bg-muted p-1 max-md:[scrollbar-width:none] max-md:mask-r-from-[calc(100%-3rem)] max-md:pr-10"
    >
      {pageMenus.map((menu) => (
        <Link
          key={menu.key}
          href={`/admin?topMenu=${menu.key}`}
          aria-current={menu.key === activeKey ? "page" : undefined}
          className={cn(
            "rounded-full px-3.5 py-1.5 text-sm font-medium whitespace-nowrap duration-200",
            menu.key === activeKey
              ? "bg-foreground text-background"
              : "text-foreground/60 hover:bg-foreground/10 hover:text-foreground",
          )}
        >
          {menu.title}
        </Link>
      ))}
    </nav>
  );
};

export const Administrator = ({
  password,
  ssoTypes,
  logo,
  pageMenus,
  footer,
  toolMenuExtra,
  themes = ["light", "dark"],
}: AdministratorProps) => {
  const searchParams = st.use.searchParams();
  const topMenu = Array.isArray(searchParams.topMenu) ? searchParams.topMenu[0] : searchParams.topMenu;
  const subMenu = Array.isArray(searchParams.subMenu) ? searchParams.subMenu[0] : searchParams.subMenu;
  const { l } = usePage();
  const pageMenu = pageMenus.find((pageMenu) => pageMenu.key === topMenu) ?? pageMenus[0];
  const menuItems = pageMenu.menus;
  const isArray = Array.isArray(menuItems);
  const me = st.use.me();
  const activeMenu = isArray ? (menuItems.find((menuItem) => menuItem.key === subMenu) ?? menuItems[0]) : menuItems;
  const Render: ComponentType = activeMenu.render;
  const labelOf = (menuItem: DataMenuItem) =>
    menuItem.label ?? l((menuItem.key.includes(".") ? menuItem.key : `${menuItem.key}.modelName`) as `admin.id`);
  if (!me.id || ["signup", "signin"].includes(topMenu ?? ""))
    return <Admin.Util.Auth ssoTypes={ssoTypes} password={password} logo={logo} />;
  return (
    <div className="min-h-screen bg-background">
      <header className="fixed inset-x-0 top-0 z-50 flex h-14 items-center gap-4 border-b border-border bg-background px-4 text-foreground">
        <div className="flex shrink-0 items-center gap-2.5">
          {logo}
          <span className="hidden text-sm text-foreground/40 lg:block">{l("admin.modelName")}</span>
        </div>
        <TopNav pageMenus={pageMenus} activeKey={pageMenu.key} />
        <div className="ml-auto flex shrink-0 items-center gap-4">
          <div className="hidden md:block">
            <Admin.View.General admin={me} />
          </div>
          <Admin.Util.ToolMenu themes={themes} extra={toolMenuExtra} />
        </div>
      </header>
      {isArray ? (
        <aside className="group fixed top-14 bottom-0 left-0 z-40 w-16 overflow-hidden border-r border-border bg-background duration-300 hover:w-60 hover:shadow-2xl">
          <nav className="flex h-full flex-col gap-0.5 overflow-x-hidden overflow-y-auto p-2">
            {menuItems.map((menuItem) => {
              const isActive = menuItem.key === (subMenu ?? menuItems[0].key);
              return (
                <Link
                  key={menuItem.key}
                  href={`/admin?topMenu=${pageMenu.key}&subMenu=${menuItem.key}`}
                  className={cn(
                    "relative flex h-11 w-56 shrink-0 items-center gap-3 rounded-xl px-3 duration-200",
                    isActive ? "bg-muted text-foreground" : "text-foreground/50 hover:bg-muted hover:text-foreground",
                  )}
                >
                  <span
                    className={cn(
                      "absolute -left-2 h-5 w-0.5 rounded-r-full bg-foreground duration-200",
                      isActive ? "opacity-100" : "opacity-0",
                    )}
                  />
                  <span className="flex size-6 shrink-0 items-center justify-center text-lg">{menuItem.icon}</span>
                  <span className="truncate text-left text-sm opacity-0 duration-200 group-hover:opacity-100">
                    {labelOf(menuItem)}
                  </span>
                </Link>
              );
            })}
          </nav>
        </aside>
      ) : null}
      <main className={cn("pt-14", isArray && "pl-16")}>
        <div className="p-4 md:p-6">
          <div className="mb-4 flex items-center gap-1.5 text-xs text-foreground/40">
            <span>{pageMenu.title}</span>
            <span>/</span>
            <span className="text-foreground/70">{labelOf(activeMenu)}</span>
          </div>
          <Render />
          {footer ? <div className="mt-10">{footer}</div> : null}
        </div>
      </main>
    </div>
  );
};
