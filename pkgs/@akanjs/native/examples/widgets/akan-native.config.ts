import { defineConfig } from "@akanjs/native/config";

export default defineConfig({
  app: { id: "com.akanjs.widgets", name: "Akan Widgets", version: "0.1.0" },
  web: { dir: "dist", build: "bun build.ts" },
  plugins: ["app", "widget"],
  deepLinks: { schemes: ["akanwidgets"] },
  widgets: {
    kinds: [
      {
        id: "order",
        name: "Order",
        description: "Where your order is",
        families: ["small", "medium", "circular", "rectangular", "inline"],
      },
    ],
  },
});
