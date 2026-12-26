import type { HmrMessage, HmrSyncNavigationKind } from "../../hmrProtocol";
import type { CsrDevRuntimeApi, RefreshRuntime } from "./csrDevRuntimeTypes";

export type HmrMessageOf<Type extends HmrMessage["type"]> = Extract<HmrMessage, { type: Type }>;

export interface HmrTraceRecord {
  kind: string;
  generation: number | undefined;
  trace: unknown;
  receivedAt: number;
  appliedAt: number | null;
}

export interface HmrRefreshRuntime extends Pick<
  RefreshRuntime,
  "injectIntoGlobalHook" | "register" | "createSignatureFunctionForTransform"
> {}

export interface HmrHost {
  __AKAN_HMR_INSTALLED__?: boolean;
  __AKAN_HMR_CLIENT__?: string;
  __AKAN_HMR_SYSTEM_PAGE__?: boolean;
  __AKAN_HMR_RUNTIME__?: string;
  __AKAN_HMR_TRACES__?: HmrTraceRecord[];
  __AKAN_DEV_SYNC_NAVIGATION__?: (href: string, kind?: HmrSyncNavigationKind) => void;
  __AKAN_DEV_SYNC_NAVIGATION_APPLYING__?: boolean;
  __AKAN_NATIVE__?: { platform?: unknown };
  __akan?: Partial<CsrDevRuntimeApi>;
  __AKAN_CSR_GENERATION__?: number;
  /** Set by the CSR dev entry: its router's own refresh. */
  __AKAN_CSR_REFRESH__?: () => unknown;
  __AKAN_SSR_EPOCH__?: number;
  __AKAN_SSR_HELLO_GENERATION__?: number;
  __AKAN_SSR_BOOT_FAILED__?: { generation: number; epoch?: number };
  __AKAN_SSR_BOOT__?: Promise<unknown>;
  __AKAN_SSR_EARLY_UPDATES__?: HmrMessageOf<"ssr-update">[] | null;
  __AKAN_DEV_RELOAD__?: () => unknown;
  __AKAN_DEV_RENDER_ERROR__?: (error: unknown) => void;
  __AKAN_RSC_CLEAR_CACHE__?: () => void;
  __AKAN_RSC_REFRESH__?: (input?: { buildId: number }) => unknown;
  __AKAN_REACT_REFRESH_READY__?: boolean;
  __AKAN_REACT_REFRESH_RUNTIME__?: HmrRefreshRuntime;
  $RefreshReg$?: (type: unknown, id: string) => void;
  $RefreshSig$?: () => (type: unknown) => unknown;
  addEventListener(type: "error", listener: (event: { error?: unknown; message?: string }) => void): void;
  addEventListener(type: "unhandledrejection", listener: (event: { reason?: unknown }) => void): void;
}

export const hmrHost = () => self as HmrHost;

//? A reload while the dev server restarts leaves the tab on the browser's own error page, which never asks again. One
//? answer is not enough: the backend being stopped still gives it, and then drops the page it was asked for.
export const reloadOnceServed = async (answered = false): Promise<void> => {
  const answers = await fetch("/_akan/app/health", { cache: "no-store" }).then(
    () => true,
    () => false,
  );
  if (answered && answers) location.reload();
  else setTimeout(() => void reloadOnceServed(answers), 400);
};

export const reloadSoon = (delay = 30) => {
  setTimeout(() => location.reload(), delay);
};
