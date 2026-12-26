import type { LayoutProps } from "akanjs/client";
import type { ReactNode } from "react";
import { type RouteArgsShape, RouteDefinition } from "../../client/route/RouteDefinition";

/** A root layout as the build writes it: a module of named exports whose render draws the layout file's own. */
export const generatedRootLayoutOf =
  <Args extends RouteArgsShape, Extra extends object>(definition: RouteDefinition<Args, Extra>) =>
  async () => {
    const { default: UserLayout } = definition.toRouteModule() as { default: (props: LayoutProps) => ReactNode };
    const GeneratedLayout = (props: LayoutProps) => <UserLayout {...props} />;
    RouteDefinition.carryArgs(GeneratedLayout, UserLayout);
    return { default: GeneratedLayout };
  };
