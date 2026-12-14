import { lazy } from "akanjs/webkit";

// These mount on interaction, long after paint; without their own boundary a loading chunk would suspend the route.
const withSuspense = { suspense: true } as const;

// Host markup only: this module has no `"use client"`, so a client component (`Loading.Skeleton`) is `undefined`
// in the thunk, and a `"use client"` barrel would make `Model.*` a boundary that refuses model-instance props.
const bodyFallback = {
  suspense: true,
  loading: () => <div className="min-h-40 w-full animate-pulse rounded-box bg-muted" />,
} as const;

export const ViewModal = /* @__PURE__ */ lazy(() => import("./ViewModal"), withSuspense);
export const EditModal = /* @__PURE__ */ lazy(() => import("./EditModal"), withSuspense);
export const View = /* @__PURE__ */ lazy(() => import("./View"), bodyFallback);
export const SureToRemove = /* @__PURE__ */ lazy(() => import("./SureToRemove"), withSuspense);
export const Remove = /* @__PURE__ */ lazy(() => import("./Remove"), withSuspense);
export const NewWrapper = /* @__PURE__ */ lazy(() => import("./NewWrapper"), withSuspense);
export const EditWrapper = /* @__PURE__ */ lazy(() => import("./EditWrapper"), withSuspense);
export const RemoveWrapper = /* @__PURE__ */ lazy(() => import("./RemoveWrapper"), withSuspense);
export const LoadInit = /* @__PURE__ */ lazy(() => import("./LoadStore").then((m) => m.LoadInit), withSuspense);
export const LoadView = /* @__PURE__ */ lazy(() => import("./LoadStore").then((m) => m.LoadView), withSuspense);
export const ViewWrapper = /* @__PURE__ */ lazy(() => import("./ViewWrapper"), withSuspense);
export const ViewEditModal = /* @__PURE__ */ lazy(() => import("./ViewEditModal"), withSuspense);
export const Edit = /* @__PURE__ */ lazy(() => import("./Edit"), withSuspense);
export const New = /* @__PURE__ */ lazy(() => import("./New"), withSuspense);
export const AdminPanel = /* @__PURE__ */ lazy(() => import("./AdminPanel"), bodyFallback);
