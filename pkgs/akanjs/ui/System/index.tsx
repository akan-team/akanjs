import { AppProvider } from "./App";
import { type CSRProviderProps, default as CSR } from "./CSR";
import { Reconnect } from "./Reconnect";
import { SelectLanguage } from "./SelectLanguage";
import { default as SSR, type SSRProviderProps } from "./SSR";
import { DevModeToggle, ThemeToggle } from "./ThemeToggle";

export type { WebAppManifest } from "akanjs/client";

export const Provider = (props: CSRProviderProps | SSRProviderProps) => {
  //? Read as the build inlines it, not through `getEnv()`: a web page then leaves the phone app's page stack out.
  if (process.env.AKAN_PUBLIC_RENDER_ENV !== "ssr") return <CSR {...(props as CSRProviderProps)} />;
  else return <SSR {...(props as SSRProviderProps)} />;
};
export const System = {
  Provider,
  /** Around one `.app()`'s element in an MCP host's view; the generated root layout's `McpAppRoot` renders it. */
  App: AppProvider,
  ThemeToggle,
  SelectLanguage,
  Reconnect,
  DevModeToggle,
};
