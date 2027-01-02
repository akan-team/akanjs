# Akan.js API reference

Generated from the akanjs sources of this release: the import paths and signatures a first app needs, so none of
them has to be looked up in `node_modules`. A stage's return type is the same chain, left out below.

## Imports (`akanjs/*`, `@apps/<app>/client`, `../cnst`, `../dict`, `../srv`, layer barrels)

```ts
import { Any, Binary, ByteStream, dayjs, Float, ID, Int, Upload } from "akanjs/base";
import { layout, page, rootLayout, router } from "akanjs/client";
import { serviceDictionary } from "akanjs/dictionary";
import { adapt, serve } from "akanjs/service";
import { endpoint, internal, None, Public } from "akanjs/signal";
import { Link } from "akanjs/ui";
import { usePageLocation } from "akanjs/webkit";
import { fetch, usePage, <Model> } from "@apps/<app>/client"; // pages and UI
import * as cnst from "../cnst"; // inside lib/<module>/, beside srv and Err
import { Err } from "../dict";
import * as srv from "../srv";
import { BookApi } from "@apps/<app>/srvkit"; // a layer barrel: common, srvkit, ui, webkit
import { signedIn } from "@libs/shared/webkit"; // a workspace created with --libs true
```

What these subpaths hold:

- `akanjs/dictionary` — locales, translations and the dictionaries behind labels, descriptions and `Err` keys.
- `akanjs/document` — database documents, filters, query builders, full-text search and persistence.
- `akanjs/service` — services, adapters, dependency injection and the business-logic runtime.
- `akanjs/store` — domain state, actions and the in-page agent's `st.tool` / `st.use` surface.
- `akanjs/client/native` — the native bridge and the built-in plugins of iOS, Android and desktop apps.
- `akanjs/native/desktop` — what an app's or a lib's own native plugin builds its desktop part from.
- `akanjs/test` — signal tests, MCP catalogue checks, `sampleOf`; `akanjs/test/ui`: `mount` for `*.ui.test.tsx`.

## Routes (`page/`)

### `page` · `akanjs/client`

```ts
page(): PageDefinition<Record<never, never>, Record<never, never>>
```

### `layout` · `akanjs/client`

```ts
layout(): LayoutDefinition<Record<never, never>>
```

### `rootLayout` · `akanjs/client`

```ts
rootLayout(): RootLayoutDefinition<Record<never, never>>
```

### `RouteBaseArgs`

```ts
lang: string;
```

### `router` · `akanjs/client`

```ts
.push(href: string, routeOptions?: RouteOptions)
.replace(href: string, routeOptions?: RouteOptions)
.canGoBack()
.backOrFallback(fallbackHref?: string, routeOptions?: RouteOptions)
.backOrReplace(href: string, routeOptions?: RouteOptions)
.back(routeOptions?: RouteOptions)
.refresh(options?: RefreshOptions)
.redirect(target: string, options?: RedirectOptions)
.notFound()
.getPath(pathname?: string)
```

### `RouteOptions`

```ts
scrollToTop?: boolean;
/** Writes the URL and the store's path and search params without asking the server for the page, as for `?peek=`; honoured only when the path stays the same. */
shallow?: boolean;
/** Lets an absolute URL on another origin through; without it the router refuses one, so a `?redirect=` handed on unchecked cannot send a visitor off-site. */
external?: boolean;
```

### `Link` · `akanjs/ui`

```ts
Link({ className, href, disabled, children, ...props }: CommonLinkProps): Element
Link.Back({ className, children, fallback }: BackProps): Element
Link.Close({ className, children }: ActionProps): Element
Link.Lang({ className, lang, children }: LangProps): Element
```

### `CommonLinkProps`

Every prop of `Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href">`, and:

```ts
/** Omitted, or with `disabled`, Link renders a plain div around the same children. */
href?: string | null;
disabled?: boolean;
scrollToTop?: boolean;
/** Replaces the current history entry instead of pushing a new one. */
replace?: boolean;
/** Applied while the current page is `href` or below it, or exactly `href` with `activeExact`; basePath-aware. */
activeClassName?: string;
activeExact?: boolean;
/** More paths under which the link counts as active, as a tab does for its detail pages. */
activeMatch?: string[];
/** Applied, with `data-pending`, while a page this link would be active on loads; never for one already held. */
pendingClassName?: string;
/** `"hover"` (the default, or `true`) loads the page on hover or keyboard focus, `"viewport"` also once it shows. */
prefetch?: LinkPrefetch;
```

### `usePageLocation` · `akanjs/webkit`

```ts
usePageLocation(): { pathname: string; params: { [key: string]: string; }; searchParams: BaseSearchParamsState; }
type BaseSearchParamsState = { [key: string]: string | string[]; }
```

### Route stages

Shared by `page()`, `layout()` and `rootLayout()`:

```ts
.param<Name extends string, Type extends RouteArgType>(name: Name & FreeName<Name, Record<never, never>>, type: Type, option?: RouteArgOption)
.search<Name extends string, Type extends RouteSearchType>(name: Name & FreeName<Name, Record<never, never>>, type: Type, option?: RouteArgOption)
.breakpoint<Name extends TailwindBreakpoint>(name: Name & FreeName<Name, Record<never, never>>)
.render(render: (args: RouteBaseArgs) => PromiseOrObject<ReactNode>)
.config(config: PageConfig)
.head(head: HeadStage<RouteBaseArgs>)
.guard(guard: (args: RouteBaseArgs, request: RouteGuardRequest) => void | Promise<void>)
.loading(render: (args: RouteBaseArgs) => PromiseOrObject<ReactNode>, { atPress }?: RouteLoadingOption)
```

Only on `page()`:

```ts
.prompt(name: string, description: string)
.app<Name extends string>(name: Name & FreeName<Name, Record<never, never>>, description: string, load: (args: RouteBaseArgs) => PromiseOrObject<ReactNode>, option?: { static?: boolean; })
```

On `layout()` and `rootLayout()`, where a line replaces its shared form above:

```ts
interface LayoutExtra { children: ReactNode; }
.param<Name extends string, Type extends RouteArgType>(name: Name, type: Type, option?: RouteArgOption)
.search<Name extends string, Type extends RouteSearchType>(name: Name, type: Type, option?: RouteArgOption)
.breakpoint<Name extends TailwindBreakpoint>(name: Name)
.notFound(render: LayoutNotFoundRender)
.error(render: LayoutErrorRender)
.loading(render: (args: RouteBaseArgs & LayoutExtra) => PromiseOrObject<ReactNode>, { atPress }?: RouteLoadingOption)
.render(render: (args: RouteBaseArgs & LayoutExtra) => PromiseOrObject<ReactNode>)
```

Only on `rootLayout()`, before `.param()` and `.search()`:

```ts
.fonts(fonts: ReactFont[])
.manifest(manifest: WebAppManifest)
.theme(theme: string)
.reconnect(on?: boolean)
.wsConnect(on?: boolean)
.notices(notices: PageNotices)
.layoutStyle(style: "mobile" | "web")
.viewport(viewport: RouteViewport)
```

## Services and adapters (`lib/_<service>/`, `srvkit/`)

### `adapt` · `akanjs/service`

```ts
adapt<Name extends string>(name: Name): AdaptorCls<{}, Record<never, never>>
adapt<Name extends string, Injection extends InjectBuilder<"use" | "env" | "memory" | "plug">>(name: Name, injectBuilder: Injection): AdaptorCls<{}, ReturnType<Injection>>
```

A class extending `adapt(name)` has `this.logger`; the server awaits its `onInit()` before the app serves and its `onDestroy()` when it stops.

### `serve` · `akanjs/service`

```ts
serve<RefName extends string, Injection extends InjectBuilder>(refName: RefName, injectBuilder: Injection, ...extendSrvs: (new (...args: never[]) => unknown)[]): ServiceCls<RefName, {}, ReturnType<Injection>>
serve<RefName extends string, Injection extends InjectBuilder>(refName: RefName, option: ServiceOptions, injectBuilder: Injection, ...extendSrvs: (new (...args: never[]) => unknown)[]): ServiceCls<RefName, {}, ReturnType<Injection>>
serve<Db extends DatabaseModel, Injection extends InjectBuilder, LibSrvs extends Cls[] = []>(db: Db, injectBuilder: Injection, ...extendSrvs: LibSrvs): ServiceCls<Db["refName"], DatabaseServiceForModel<Db, LibSrvs>, ReturnType<Injection>>
serve<Db extends DatabaseModel, Injection extends InjectBuilder, LibSrvs extends Cls[] = []>(db: Db, option: ServiceOptions, injectBuilder: Injection, ...extendSrvs: LibSrvs): ServiceCls<Db["refName"], DatabaseServiceForModel<Db, LibSrvs>, ReturnType<Injection>>
```

`onInit()` runs in every process that starts the app, an `ops` command too; `onServe()` only in one that serves, before its port opens: take over what a stopped server left open there.

### `ServiceOptions`

```ts
enabled?: boolean | (() => boolean);
/** The `SERVER_MODE` process that mounts the module, endpoints included; `all` mounts every mode and an unset mode mounts everywhere. */
serverMode?: "batch" | "federation";
/** The operation modes the module mounts in; `modules: ["@edge"]` selects every module that lists `edge`. */
operationMode?: ("local" | "edge" | "cloud" | "module")[];
```

## Endpoints (`*.signal.ts`)

`endpoint(srv.<module>, ({ query, mutation, pubsub, message }) => ({ … }))`: each builder takes the return type and a `SignalOption`, then chains the stages below and ends in `.exec()`, which only a `pubsub` may leave out.

### `endpoint` · `akanjs/signal`

```ts
endpoint<SrvModule extends ServiceModel, Builder extends EndpointBuilder<SrvModule>, LibEndpoints extends readonly EndpointCls[]>(srv: SrvModule, builder: Builder & RequireExec<Builder>, ...libEndpoints: LibEndpoints): EndpointCls<SrvModule, LibEndpoints extends readonly [] ? ReturnType<Builder> : Assign<MergeEndpointMetas<LibEndpoints, unknown>, ReturnType<Builder>>>
```

### `BuildEndpoint`

```ts
query<Returns extends ConstantFieldTypeInput = ConstantFieldTypeInput, Nullable extends boolean = false>(returnRef: Returns, signalOption?: SignalOption<Returns, Nullable> & StreamedOption<Returns>)
mutation<Returns extends ConstantFieldTypeInput = ConstantFieldTypeInput, Nullable extends boolean = false>(returnRef: Returns, signalOption?: SignalOption<Returns, Nullable> & StreamedOption<Returns>)
pubsub<Returns extends ConstantFieldTypeInput = ConstantFieldTypeInput, Nullable extends boolean = false>(returnRef: Returns & NotStreamed<Returns>, signalOption?: SignalOption<Returns, Nullable>)
message<Returns extends ConstantFieldTypeInput = ConstantFieldTypeInput, Nullable extends boolean = false>(returnRef: Returns & NotStreamed<Returns>, signalOption?: SignalOption<Returns, Nullable>)
```

### `EndpointInfo`

```ts
.param<ArgName extends string, Arg extends ParamFieldType>(name: string, arg: Arg, option?: Omit<EndpointArgProps, "nullable">)
.body<ArgName extends string, ExplicitType = unknown, Arg extends ConstantFieldTypeInput = PlainTypeToFieldType<ExplicitType>, Optional extends boolean = false>(name: ArgName, arg: Arg, option?: EndpointArgProps<Optional>)
.room<ArgName extends string, ExplicitType = unknown, Arg extends ConstantFieldTypeInput = PlainTypeToFieldType<ExplicitType>>(name: string, arg: Arg, option?: Omit<EndpointArgProps, "nullable">)
.msg<ArgName extends string, ExplicitType = unknown, Arg extends ConstantFieldTypeInput = PlainTypeToFieldType<ExplicitType>, Optional extends boolean = false>(name: string, arg: Arg, option?: EndpointArgProps<Optional>)
.search<ArgName extends string, ExplicitType = unknown, Arg extends ConstantFieldTypeInput = PlainTypeToFieldType<ExplicitType>>(name: string, arg: Arg, option?: Omit<EndpointArgProps, "nullable">)
.with<ArgType, Optional extends boolean = false>(argRef: InternalArgCls<ArgType>, option?: InternalArgProps<Optional>)
.exec<ExecFn extends (this: Srvs, ...args: [...ServerArgs, ...ExecInternalArgs<ReqType, InternalArgs>]) => ReqType extends "pubsub" ? Promise<void> | void : PromiseOrObject<ExecReturns<Returns> | (Nullable extends true ? null | undefined : never)>>(execFn: ExecFn)
```

`.search()` is always optional and takes no `nullable`: the caller may omit it or pass `null`, and the handler gets `T | undefined`.

### `EndpointArgProps`

```ts
nullable?: Optional;
example?: string | number | boolean | Dayjs;
/** The most items a list argument takes, 10,000 unless named; nested lists count too, and `Infinity` lifts it. */
maxItems?: number;
```

### `SignalOption`

```ts
nullable?: Nullable;
name?: string;
default?: boolean;
path?: string;
serverMode?: "federation" | "batch" | "all";
/** Milliseconds; the server rejects with `base.error.gatewayTimeout` and the client sizes its request budget from it. */
timeout?: number;
/** Jobs of a `process` one server runs at once, 1 unless named. */
concurrency?: number;
partial?: _Key[] | readonly _Key[];
/** Milliseconds to reuse the answer, keyed by endpoint and arguments; unset caches nothing. */
cache?: number;
/** Calls per caller per window, refused with 429 `base.error.tooManyRequests`. */
rateLimit?: false | RateLimitBudget;
guards?: GuardCls[];
middlewares?: MiddlewareCls[];
prefix?: false | string;
globalPrefix?: false;
/** HTTP verb of a `mutation`, `POST` unless named. */
method?: HttpMutationMethod;
/** Lets another site's page post a form to a `mutation`, also with no origin named, as a payment page's return is. */
crossSite?: true;
/** Marks the `mutation` a form's file fields upload to. */
fileUpload?: boolean | "each";
/** `false` keeps it out of the MCP catalogue (default `true`), and `"agent"` keeps it off `/mcp` while the in-process agent (`AgentToolsRole`, `agentService.loop`) still lists it; curation, not authorization — HTTP still serves it. */
mcp?: McpShelf;
/** A `mutation`'s MCP `destructiveHint` where its key misleads: `true` for `archiveOrder`, `false` for a `drop…` that loses nothing. */
destructive?: boolean;
/** The errors this endpoint throws on purpose, by status. */
errors?: EndpointErrors;
enabled?: InternalEnabled;
operationMode?: ("cloud" | "edge" | "local" | (string & {}))[];
/** A `cron` under a host that stops its app when idle (`option.hostApps`). */
wake?: false | ((this: any) => Date | Promise<Date | null> | null);
/** The IANA zone a `cron` runs in (`Asia/Seoul`); unset, the server's. */
timeZone?: string;
```

## Dictionaries (`*.dictionary.ts`)

### `serviceDictionary` · `akanjs/dictionary`

```ts
serviceDictionary<Languages extends [string, ...string[]] = [string]>(languages?: Languages): ServiceDictInfo<Languages, never, never, never>
```

### `FunctionTranslation`

```ts
.desc(descTrans: Languages)
.arg<TransMap extends { [key: string]: FieldTranslation<Languages>; }>(translate: (t: (trans: Languages) => FieldTranslation<Languages>) => TransMap)
```

### `FieldTranslation`

```ts
.desc(descTrans: Languages)
```

## App config (`akan.config.ts`)

### `AppConfig` · `akanjs`

```ts
type AppConfig = AppConfigInput | ((app: AppConfigContext) => AppConfigInput)
```

### `AppConfigInput` · `akanjs`

```ts
database?: DeepPartial<AkanDatabaseConfig>;
/** Baked into every client bundle, since a prebuilt CSR shell or mobile bundle never asks the server; `new AkanApp({ prefix })` still overrides the server and every server-rendered page. */
api?: DeepPartial<AkanApiConfig>;
routes?: AkanRouteConfig[];
/** Mounts `libs/<lib>/page` under `page/(libs)/(<lib>)` on sync: `true` every lib dependency with a `page` folder, an array exactly those libs, `false` (the default) nothing, removing what a previous sync created. */
syncPageLibs?: string[] | boolean;
externalLibs?: string[];
/** Dependencies whose install scripts `bun install --production` runs, in the image and in a desktop app's server. */
trustedDependencies?: string[];
/** Code that runs in a process of its own, such as a native addon the server must not load. */
workers?: DeepPartial<AkanWorkersConfig>;
barrelImports?: string[];
optimizeImports?: string[];
images?: DeepPartial<AkanImageConfig>;
i18n?: DeepPartial<AkanI18nConfig>;
publicEnv?: string[];
secrets?: string[];
assets?: DeepPartial<AkanAssetsConfig>;
docker?: DockerOption;
web?: AkanWebOption;
bin?: AkanBinConfig;
native?: AkanNativeAppConfig;
plugins?: AkanPlugin[];
pipeline?: AppPipelineConfig;
preview?: AkanPreviewConfig;
```

### `AkanWebOption` · `akanjs`

```ts
type AkanWebOption = boolean | { csr: boolean; }
```

### `AkanI18nConfig`

```ts
defaultLocale: string;
locales: string[];
/** `"always"` (absent means this) serves every page under `/<locale>/…` and redirects an unprefixed path by Accept-Language; `"as-needed"` serves the default locale's pages unprefixed, so a single-locale app has no prefix. */
localePrefix?: "always" | "as-needed";
/** The one clock of pages, `dayjs`, cron and backups, as `"Asia/Seoul"`. */
timeZone?: string;
```
