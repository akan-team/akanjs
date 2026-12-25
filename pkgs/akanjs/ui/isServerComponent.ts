import * as React from "react";

//? `react` under `react-server` has no hooks, which tells a server component's render from a client component's.
export const isServerComponent = !("useSyncExternalStore" in React);
