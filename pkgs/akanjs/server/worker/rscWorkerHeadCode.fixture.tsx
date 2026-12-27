import type { ReactNode } from "react";
import { layout, page } from "../../client/route/routeBuilders";
import { scriptNonce } from "../../client/scriptPolicy";
import type { PagesContext } from "./routeTreeBuilder";

let draws = 0;

const pageOf = (name: string, head: ReactNode = null) =>
  page()
    .config({ rscPatchHeadSafe: true })
    .head(() => (
      <>
        <title>{name}</title>
        {head}
      </>
    ))
    .render(() => <p>{`${name} body`}</p>);

const layoutOf = (name: string, head: () => ReactNode) =>
  layout()
    .head(head)
    .render(({ children }) => <section data-layout={name}>{children}</section>);

export const pages: PagesContext = {
  "./__root_layout.tsx": async () => ({ default: ({ children }: { children: ReactNode }) => children }),
  "./shop/_layout.tsx": async () => ({
    default: layoutOf("shop", () => (
      <>
        <meta name="shop" content="open" />
        <script nonce={scriptNonce()}>{`globalThis.drawn = ${++draws}`}</script>
        <script async nonce={scriptNonce()} src="/tag.js" />
        <script type="application/ld+json">{'{"@type":"Store"}'}</script>
        <style nonce={scriptNonce()}>{"main{color:red}"}</style>
      </>
    )),
  }),
  "./shop/shelf.tsx": async () => ({ default: pageOf("shelf") }),
  "./shop/cart.tsx": async () => ({ default: pageOf("cart") }),
  "./shop/item.tsx": async () => ({
    default: pageOf("item", <script type="application/ld+json">{'{"@type":"Product"}'}</script>),
  }),
  "./shop/news/_layout.tsx": async () => ({
    default: layoutOf("news", () => <script>{"globalThis.news = true"}</script>),
  }),
  "./shop/news/today.tsx": async () => ({ default: pageOf("today") }),
  "./shop/sale/_layout.tsx": async () => ({
    default: layoutOf("sale", () => <style>{"main{color:blue}"}</style>),
  }),
  "./shop/sale/today.tsx": async () => ({ default: pageOf("sale") }),
};
