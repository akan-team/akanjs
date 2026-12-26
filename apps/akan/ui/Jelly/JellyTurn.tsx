"use client";
import { lazy } from "akanjs/webkit";

const loading = () => <div aria-busy="true" className="h-5 w-28 animate-pulse rounded-full bg-foreground/10" />;

//? `_overrides.tsx` is on every page, and `DefaultSteps` brings the chat's bubbles, tool rows and markdown with it.
export const JellyTurn = lazy(() => import("./JellyTurn_Dynamic"), { ssr: false, loading });
