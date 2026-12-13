import type { HmrHost } from "./hmrHost";

export interface SsrDevShimConfig {
  generation: number;
  vendorFile: string | null;
  epoch: number | null;
  vendors: string[];
}

export interface SsrDevBuild {
  generation?: number;
  vendorFile?: string | null;
  epoch?: number | null;
}

export interface WebpackRequire {
  (id: unknown): unknown;
  u?: unknown;
}

export interface SsrDevShimHost extends HmrHost {
  __webpack_chunk_load__: (id: string) => unknown;
  __webpack_require__: WebpackRequire;
  location: { reload(): void };
}
