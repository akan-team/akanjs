import { SsrDevBoot } from "./ssrDevBoot";
import type { SsrDevShimConfig, SsrDevShimHost } from "./ssrDevShimTypes";

declare const __AKAN_SSR_SHIM_CONFIG__: SsrDevShimConfig;
declare const __AKAN_SSR_RUNTIME_URL__: string;

new SsrDevBoot(self as unknown as SsrDevShimHost, __AKAN_SSR_SHIM_CONFIG__, __AKAN_SSR_RUNTIME_URL__).install();
