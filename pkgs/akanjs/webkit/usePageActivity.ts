"use client";
import { usePageActivityState } from "akanjs/client";

/** Where this page stands in the CSR stack. Outside one — SSR, a layout, a plain web page — it is always `current`. */
export const usePageActivity = () => usePageActivityState().activity;
