"use client";

import { getCookie, setCookie, usePage } from "akanjs/client";
import { st } from "akanjs/store";
import { useLayoutEffect } from "react";
import { Dropdown } from "../Dropdown";
import { buttonRecipe } from "../recipe";
import { Switch } from "../Switch";

export const DevModeToggle = () => {
  const { l } = usePage();
  const devMode = st.use.devMode({ agent: false });
  return (
    <div className="flex cursor-pointer items-center">
      <span className="me-2 text-sm whitespace-nowrap">{l("base.devMode")}</span>
      <Switch
        aria-label={l("base.devMode")}
        checked={devMode}
        onChange={(checked) => {
          st.do.setDevMode(checked);
        }}
      />
    </div>
  );
};

const keptSeconds = 60 * 60 * 24 * 365;
const keepTheme = (theme: string) => setCookie("theme", theme, { maxAge: keptSeconds });

export interface ThemeToggleProps {
  themes?: string[];
}
export const ThemeToggle = ({ themes }: ThemeToggleProps) => {
  const { l } = usePage();
  const theme = st.use.theme();
  const applyTheme = st
    .tool("applyTheme")
    .desc(`Switch this page's color theme. One of: ${themes?.join(", ") ?? "none"}.`)
    .arg("theme", String)
    .exec((theme) => {
      document.documentElement.setAttribute("data-theme", theme);
      keepTheme(theme);
      st.do.setTheme(theme);
    });
  useLayoutEffect(() => {
    if (!themes) return;
    const cookieTheme = getCookie("theme");
    const documentTheme = document.documentElement.getAttribute("data-theme");
    //? Safari ends a cookie a script wrote seven days after the write, whatever age it names.
    if (cookieTheme && themes.includes(cookieTheme)) keepTheme(cookieTheme);
    // Cookie outranks the live attribute: a cached RSC tree can restore a stale data-theme on <html>.
    const next =
      cookieTheme && themes.includes(cookieTheme)
        ? cookieTheme
        : documentTheme && themes.includes(documentTheme)
          ? documentTheme
          : themes[0];
    document.documentElement.setAttribute("data-theme", next);
    st.do.setTheme(next);
  }, [themes]);

  if (!themes || themes.length <= 1) return null;
  if (themes.length === 2)
    return (
      <div className="flex items-center gap-1 text-foreground">
        <svg aria-hidden xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" className="size-4">
          <g strokeLinejoin="round" strokeLinecap="round" strokeWidth="2" fill="none" stroke="currentColor">
            <circle cx="12" cy="12" r="4"></circle>
            <path d="M12 2v2"></path>
            <path d="M12 20v2"></path>
            <path d="m4.93 4.93 1.41 1.41"></path>
            <path d="m17.66 17.66 1.41 1.41"></path>
            <path d="M2 12h2"></path>
            <path d="M20 12h2"></path>
            <path d="m6.34 17.66-1.41 1.41"></path>
            <path d="m19.07 4.93-1.41 1.41"></path>
          </g>
        </svg>
        <Switch
          aria-label={`${l("base.theme")}: ${themes[1]}`}
          checked={theme === themes[1]}
          onChange={(checked) => {
            applyTheme(checked ? themes[1] : themes[0]);
          }}
        />
        <svg aria-hidden xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" className="size-4">
          <g strokeLinejoin="round" strokeLinecap="round" strokeWidth="2" fill="none" stroke="currentColor">
            <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"></path>
          </g>
        </svg>
      </div>
    );
  return (
    <Dropdown
      buttonClassName="m-1"
      value={
        <>
          {l("base.theme")}
          <svg
            aria-hidden
            width="12px"
            height="12px"
            className="inline-block h-2 w-2 fill-current opacity-60"
            xmlns="http://www.w3.org/2000/svg"
            viewBox="0 0 2048 2048"
          >
            <path d="M1799 349l242 241-1017 1017L7 590l242-241 775 775 775-775z"></path>
          </svg>
        </>
      }
      dropdownClassName="w-52 bg-border"
      content={themes.map((theme) => (
        <li key={theme}>
          <button
            type="button"
            className={buttonRecipe({ variant: "ghost", size: "sm" }, "w-full justify-start")}
            onClick={() => {
              applyTheme(theme);
            }}
          >
            {theme}
          </button>
        </li>
      ))}
    />
  );
};
