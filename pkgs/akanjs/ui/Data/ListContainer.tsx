"use client";
import { type DataList, Int } from "akanjs/base";
import {
  cn,
  type DataAction,
  type DataColumn,
  type DataTool,
  fetch,
  type ModelInsightProps,
  type ModelProps,
  usePage,
} from "akanjs/client";
import { ConstantRegistry, labelOf } from "akanjs/constant";
import type { FetchInitForm, QuerySetting, SliceMeta } from "akanjs/fetch";
import { st } from "akanjs/store";
import { usePageLocation, useScreenScope } from "akanjs/webkit";
import { type ReactNode, useEffect, useRef, useState } from "react";
import {
  AiOutlineAppstore,
  AiOutlineFileExcel,
  AiOutlineFileText,
  AiOutlineMore,
  AiOutlinePlus,
  AiOutlineRedo,
  AiOutlineUnorderedList,
} from "react-icons/ai";
import { isAnswered } from "../../common/answeredFailure";
import { agentAttrs } from "../agentAttrs";
import { badgeRecipe } from "../Badge";
import { buttonRecipe } from "../Button";
import { Dropdown } from "../Dropdown";
import { LoadFailed } from "../Load/LoadFailed";
import { Loading } from "../Loading";
import { Model } from "../Model";
import { type RowVerb, useRowVerbTool } from "../Model/useRowVerbTool";
import { Select } from "../Select";
import { sliceNamesOf } from "../sliceNamesOf";
import { UiError } from "../uiError";
import DataCardList from "./CardList";
import { columnKey, downloadBlob, toCsvBlob, toJsonBlob } from "./dataExport";
import { dictLabel } from "./dataText";
import {
  QueryMakerArgs,
  QueryMakerKey,
  type QueryMakerState,
  type ResolvedQuerySetting,
  resolveQuerySetting,
  useQueryMaker,
} from "./QueryMaker";
import SliceEditModal from "./SliceEditModal";
import DataTableList from "./TableList";
import { useViewModal } from "./useViewModal";
import ViewActions from "./ViewActions";
import "../modelRuntime";
import { modelStateNow, namedStore, useModelState } from "../namedStore";

const controlClassName = "h-9";
const pageLimits = [10, 20, 50, 100];
const menuItemClassName = "flex w-full flex-nowrap justify-start gap-2";

export interface ListContainerProps<
  _T extends string,
  _State,
  Input,
  Full extends { id: string },
  Light extends { id: string },
> {
  className?: string;
  cardListClassName?: string;
  /** Initial mode; the toolbar toggle switches it from here. */
  type?: "card" | "list";
  /** Fixed filter query for this listing. Given one, the panel is scoped and offers no query maker. */
  query?: QuerySetting;
  /** Summary column to filter query. A `?filter=<column>` link opens the listing on the query it names. */
  queryMap?: { [column: string]: QuerySetting };
  /** Initial fetch form: page, limit, sort, and the default values a new model starts from. */
  init?: FetchInitForm<Input, any>;
  slice: SliceMeta;
  create?: boolean;
  title?: ReactNode;
  sort?: unknown;
  columns?: DataColumn<any>[];
  tools?: DataTool[] | ((modelList: Light[]) => DataTool[]);
  /** In the view modal `idx` is the record's place on the loaded page, -1 for a record the page does not list. */
  actions?: DataAction[] | ((item: Light, idx: number) => DataAction[]);
  renderDashboard?: ({
    summary,
    hidePresents,
    onSelect,
    queryKey,
  }: {
    summary: Record<string, unknown>;
    hidePresents?: boolean;
    /** Applies one summary column's filter to this listing, in place. */
    onSelect: (setting: QuerySetting) => void;
    /** The filter key the listing is showing right now. */
    queryKey: string;
  }) => ReactNode;
  renderItem?: (props: ModelProps<any, any>) => ReactNode;
  renderTemplate?: (props: any) => ReactNode | null;
  renderTitle?: (model: Full) => string | ReactNode;
  /** The view modal's title, `renderTitle` when left out; `false` draws the view without a title bar. */
  renderViewTitle?: ((model: Full) => string | ReactNode) | false;
  renderView?: (model: Full) => ReactNode | null;
  /**
   * Mirrors the open view modal in the URL as `?action=view&modelId=<id>`, keeping every other param, and opens the
   * record such a link names, listed or not. Give it to one listing per page: the params do not name the model.
   */
  viewInUrl?: boolean;
  /** Draws the record's `actions`, all but "view", in the view modal's bottom bar; `false` leaves the bar out. */
  viewActions?: boolean;
  renderQueryMaker?: () => ReactNode;
  renderInsight?: (props: ModelInsightProps) => ReactNode;
  renderLoading?: () => ReactNode;
}

type SliceNames = ReturnType<typeof sliceNamesOf>["namesOfSlice"];
type ListProps<Input, Full extends { id: string }, Light extends { id: string }> = ListContainerProps<
  string,
  unknown,
  Input,
  Full,
  Light
>;

interface ListQuerySetup<Input> extends Pick<
  ListProps<Input, { id: string }, { id: string }>,
  "slice" | "query" | "queryMap" | "sort" | "init"
> {
  namesOfSlice: SliceNames;
}

const useListQuery = <Input,>({ slice, namesOfSlice, query, queryMap, sort, init }: ListQuerySetup<Input>) => {
  const { searchParams } = usePageLocation();
  const filter = Array.isArray(searchParams.filter) ? searchParams.filter[0] : searchParams.filter;
  const initQuery = query ?? (filter ? queryMap?.[filter] : undefined);
  // Kept here as well, since a filter whose load failed is nowhere in the store.
  const applied = useRef<ResolvedQuerySetting | null>(null);
  const queryState = useQueryMaker({
    slice,
    query: initQuery,
    onApply: (setting) => {
      applied.current = setting;
      void namedStore.do[namesOfSlice.setQueryArgsOfModel](setting.queryKey, setting.args);
    },
  });
  const modelList = useModelState(namesOfSlice, "modelList", { agent: false });
  const modelListLoading = useModelState(namesOfSlice, "modelListLoading", { agent: false });
  const [failed, setFailed] = useState<{ error: unknown; list: unknown } | null>(null);
  const load = () => {
    // The init form rides the argument after the slice's own, so every positional slot has to be filled first.
    const queryArgs = new Array(slice.argLength).fill(null) as unknown[];
    const setting = applied.current ?? (initQuery ? resolveQuerySetting(initQuery) : null);
    if (setting) [queryArgs[0], queryArgs[1]] = [setting.queryKey, setting.args];
    void namedStore.do[namesOfSlice.initModel](...queryArgs, { sort, ...init }).catch((error: unknown) => {
      setFailed({ error, list: modelStateNow(namesOfSlice, "modelList") });
      // One nobody was told of is a bug, and the page's error reports hear of it only uncaught.
      if (!isAnswered(error)) throw error;
    });
  };
  useEffect(load, []);
  // Whatever loads the list next, a refresh or another filter, puts a new one in its place.
  const isFailed = failed?.list === modelList && !modelList.length && !modelListLoading;
  return { queryState, loadFailure: isFailed ? <LoadFailed error={failed.error} onRetry={load} /> : null };
};

const useViewActions = <Full extends { id: string }, Light extends { id: string }>(
  slice: SliceMeta,
  actions: DataAction[] | ((item: Light, idx: number) => DataAction[]),
  inUrl: boolean,
  namesOfSlice: SliceNames,
) => {
  const { editInView } = useViewModal(slice, { inUrl });
  return (model: Full) => {
    const loaded = modelStateNow(namesOfSlice, "modelList");
    const actionsOfModel = Array.isArray(actions)
      ? actions
      : actions(
          model as unknown as Light,
          loaded.findIndex((item) => item.id === model.id),
        );
    const remaining = actionsOfModel.filter((action) => !!action && action !== "view");
    return remaining.length ? (
      <ViewActions model={model} slice={slice} actions={remaining} onEdit={editInView} />
    ) : null;
  };
};

// `summary` is an app-level state key, so it is read off the state; built as a value, not `<ModelDashboard />`,
// since a component type created in render remounts every render and loses the picked tile.
const useListDashboard = (
  renderDashboard: ListProps<unknown, { id: string }, { id: string }>["renderDashboard"],
  queryState: QueryMakerState,
) => {
  const summary = namedStore.sel((state) => state.summary as Record<string, unknown> | undefined);
  const summaryLoading = namedStore.sel((state) => !!state.summaryLoading);
  return !renderDashboard || !summary ? null : summaryLoading ? (
    <Loading.Skeleton className="mb-4" active />
  ) : (
    renderDashboard({
      summary,
      hidePresents: true,
      onSelect: queryState.applySetting,
      queryKey: queryState.setting.queryKey,
    })
  );
};

interface ListToolsSetup<Full extends { id: string }, Light extends { id: string }>
  extends
    Pick<ListProps<unknown, Full, Light>, "slice" | "renderTemplate" | "renderView">,
    Required<Pick<ListProps<unknown, Full, Light>, "columns" | "actions" | "create">> {
  l: ReturnType<typeof usePage>["l"];
  namesOfSlice: SliceNames;
  setView: (view: "card" | "list") => void;
  modelListLoading: string | boolean;
}

const useListTools = <Full extends { id: string }, Light extends { id: string }>({
  l,
  slice,
  namesOfSlice,
  setView,
  columns,
  actions,
  create,
  renderTemplate,
  renderView,
  modelListLoading,
}: ListToolsSetup<Full, Light>) => {
  const { refName, sliceName } = slice;
  // Toolbar controls publish under their store action's name; one the toolbar does not draw registers nothing.
  const sortKeys = fetch.sortKeyMap?.get(refName) ?? [];
  const columnTitle = (column: DataColumn<any>) =>
    typeof column !== "string" && column.title
      ? column.title
      : dictLabel(l._, `${sliceName}.${columnKey(column)}`, columnKey(column));
  const loadedList = () => [...(namedStore.get()[namesOfSlice.modelList] as DataList<Light>)];
  const whileLoaded = () => (modelListLoading ? `The ${refName} list is still loading.` : true);
  const setViewOfModel = st
    .tool(namesOfSlice.setViewOfModel, { taint: "exempt" })
    .desc(`Render the ${refName} list as cards or as a table.`)
    .arg("mode", String, { oneOf: ["card", "list"] })
    .exec((mode) => {
      setView(mode);
    });
  const setSortOfModel = st
    .tool(sortKeys.length > 1 ? namesOfSlice.setSortOfModel : null, { taint: "exempt" })
    .desc(`Reorder the ${refName} list.`)
    .arg("sortKey", String, { oneOf: sortKeys })
    .exec((sortKey) => namedStore.do[namesOfSlice.setSortOfModel](sortKey));
  const setLimitOfModel = st
    .tool(namesOfSlice.setLimitOfModel, { taint: "exempt" })
    .desc(`Set how many ${refName} rows one page holds.`)
    .arg("limit", Int, { oneOf: pageLimits })
    .exec((limit) => namedStore.do[namesOfSlice.setLimitOfModel](limit));
  const refreshModel = st
    .tool(namesOfSlice.refreshModel, { settle: false })
    .desc(`Reload the ${refName} list from the server.`)
    .exec(() => namedStore.do[namesOfSlice.refreshModel]());
  const newModel = st
    .tool(renderTemplate && create ? namesOfSlice.newModel : null)
    .desc(`Open the form that creates a ${refName}.`)
    .exec(() => namedStore.do[namesOfSlice.newModel]());
  const exportCsvOfModel = st
    .tool(namesOfSlice.exportCsvOfModel, { guard: whileLoaded })
    .desc(`Download the loaded page of ${refName} rows as a CSV file.`)
    .exec(() => {
      downloadBlob(toCsvBlob(columns, loadedList(), columnTitle), `${sliceName}.csv`);
    });
  const exportJsonOfModel = st
    .tool(namesOfSlice.exportJsonOfModel, { guard: whileLoaded })
    .desc(`Download the loaded page of ${refName} rows as a JSON file.`)
    .exec(() => {
      downloadBlob(toJsonBlob(loadedList()), `${sliceName}.json`);
    });

  // Row verbs for the buttons `Data.Item` draws, taking the id as an argument; an `actions` factory decides per row,
  // so it publishes none. The editor's own verbs come from `Model.EditModal`/`ViewModal` while they are open.
  const rowActions = Array.isArray(actions) ? actions : [];
  const rowVerbName = (verb: RowVerb, shown: unknown) =>
    rowActions.includes(verb) && shown ? namesOfSlice[`${verb}Model`] : null;
  useRowVerbTool("edit", refName, rowVerbName("edit", renderTemplate), (modelId) =>
    namedStore.do[namesOfSlice.editModel](modelId),
  );
  useRowVerbTool("view", refName, rowVerbName("view", renderView), (modelId) =>
    namedStore.do[namesOfSlice.viewModel](modelId),
  );
  useRowVerbTool("remove", refName, rowVerbName("remove", true), (modelId) =>
    namedStore.do[namesOfSlice.removeModel](modelId),
  );
  return {
    sortKeys,
    setViewOfModel,
    setSortOfModel,
    setLimitOfModel,
    refreshModel,
    newModel,
    exportCsvOfModel,
    exportJsonOfModel,
  };
};

type ListTools = ReturnType<typeof useListTools>;

interface ExportItemProps {
  icon: ReactNode;
  label: string;
  onExport: ListTools["exportCsvOfModel"];
}
const ExportItem = ({ icon, label, onExport }: ExportItemProps) => (
  <li>
    <button
      type="button"
      className={buttonRecipe({ variant: "ghost", size: "sm" }, menuItemClassName)}
      onClick={onExport}
      {...agentAttrs(onExport)}
    >
      {icon}
      <span>{label}</span>
    </button>
  </li>
);

interface ListToolbarProps<Light extends { id: string }>
  extends
    Pick<ListProps<unknown, { id: string }, Light>, "slice" | "query" | "renderTemplate" | "title">,
    Required<Pick<ListProps<unknown, { id: string }, Light>, "create" | "tools">> {
  count: number;
  l: ReturnType<typeof usePage>["l"];
  limitOfModel: number;
  listTools: ListTools;
  modelLabel: string;
  modelListLoading: string | boolean;
  namesOfSlice: SliceNames;
  queryState: QueryMakerState;
  sortOfModel: string;
  view: "card" | "list";
}

const ListMenu = <Light extends { id: string }>({
  l,
  listTools,
  modelListLoading,
  namesOfSlice,
  tools,
}: Pick<ListToolbarProps<Light>, "l" | "listTools" | "modelListLoading" | "namesOfSlice" | "tools">) => {
  const modelList = namedStore.use[namesOfSlice.modelList]() as DataList<Light>;
  const isRefreshing = useModelState(namesOfSlice, "isRefreshingOfModel", { agent: false });
  return (
    <Dropdown
      buttonClassName={buttonRecipe({ variant: "outline", size: "icon" }, ["size-9", controlClassName])}
      aria-label={l("base.more")}
      value={<AiOutlineMore />}
      content={
        modelListLoading && !isRefreshing ? null : (
          <>
            {(Array.isArray(tools) ? tools : tools([...modelList])).map((tool) => (
              <li key={tool.key}>
                <tool.render />
              </li>
            ))}
            <ExportItem
              icon={<AiOutlineFileExcel />}
              label={l("base.exportCsv")}
              onExport={listTools.exportCsvOfModel}
            />
            <ExportItem
              icon={<AiOutlineFileText />}
              label={l("base.exportJson")}
              onExport={listTools.exportJsonOfModel}
            />
          </>
        )
      }
    />
  );
};

const ListToolbar = <Light extends { id: string }>({
  count,
  create,
  l,
  limitOfModel,
  listTools,
  modelLabel,
  modelListLoading,
  namesOfSlice,
  query,
  queryState,
  renderTemplate,
  slice,
  sortOfModel,
  title,
  tools,
  view,
}: ListToolbarProps<Light>) => {
  const { refName } = slice;
  const { sortKeys, setViewOfModel, setSortOfModel, setLimitOfModel, refreshModel, newModel } = listTools;
  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
      <div className="flex min-w-0 items-center gap-2">
        <h2 className="truncate text-xl font-semibold tracking-tight text-foreground">{title ?? modelLabel}</h2>
        <span className={badgeRecipe({ variant: "outline", size: "sm" }, "tabular-nums")}>
          {count.toLocaleString()}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex rounded-field border border-border p-0.5">
          {(["card", "list"] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              aria-pressed={view === mode}
              title={mode === "card" ? l("base.cardView") : l("base.tableView")}
              className={buttonRecipe({ variant: view === mode ? "default" : "ghost", size: "sm" }, "h-8 px-2.5")}
              onClick={() => {
                void setViewOfModel(mode);
              }}
              {...agentAttrs(setViewOfModel)}
            >
              {mode === "card" ? <AiOutlineAppstore /> : <AiOutlineUnorderedList />}
              <span className="sr-only">{mode === "card" ? l("base.cardView") : l("base.tableView")}</span>
            </button>
          ))}
        </div>
        {query ? null : (
          <QueryMakerKey
            className="w-44 min-w-0"
            selectClassName={cn("min-h-0", controlClassName)}
            slice={slice}
            state={queryState}
          />
        )}
        {sortKeys.length < 2 ? null : (
          <Select<string>
            className="w-36 min-w-0"
            selectClassName={cn("min-h-0", controlClassName)}
            aria-label={l("base.sortBy")}
            value={sortOfModel}
            options={sortKeys.map((sortKey) => ({
              label: dictLabel(l._, `${refName}.sort.${sortKey}`, sortKey),
              value: sortKey,
            }))}
            onChange={setSortOfModel}
          />
        )}
        <Select<number>
          className="w-36 min-w-0"
          selectClassName={cn("min-h-0", controlClassName)}
          aria-label={l("base.rowsPerPage")}
          value={limitOfModel}
          options={pageLimits.map((limit) => ({
            label: `${limit} ${l("base.perPage")}`,
            value: limit,
          }))}
          onChange={setLimitOfModel}
        />
        <button
          type="button"
          title={l("base.refresh")}
          className={buttonRecipe({ variant: "outline", size: "icon" }, ["size-9", controlClassName])}
          onClick={refreshModel}
          {...agentAttrs(refreshModel)}
        >
          <AiOutlineRedo className={modelListLoading ? "animate-spin" : ""} />
        </button>
        <ListMenu
          l={l}
          listTools={listTools}
          modelListLoading={modelListLoading}
          namesOfSlice={namesOfSlice}
          tools={tools}
        />
        {renderTemplate && create ? (
          <button
            type="button"
            onClick={newModel}
            {...agentAttrs(newModel)}
            className={buttonRecipe({ variant: "primary", size: "sm" }, controlClassName)}
          >
            <AiOutlinePlus /> {l("base.new")}
          </button>
        ) : null}
      </div>
    </div>
  );
};

export default function ListContainer<
  T extends string,
  State,
  Input,
  Full extends { id: string },
  Light extends { id: string },
>({
  className,
  cardListClassName,
  type = "card",
  query,
  queryMap,
  init,
  create = true,
  slice,
  title,
  sort,
  columns = ["id", "createdAt", "updatedAt"],
  actions = ["remove", "edit", "view"],
  tools = [],
  renderDashboard,
  renderItem,
  renderTemplate,
  renderTitle,
  renderViewTitle,
  renderView,
  viewInUrl = false,
  viewActions = true,
  renderQueryMaker,
  renderInsight,
  renderLoading,
}: ListContainerProps<T, State, Input, Full, Light>) {
  const { l } = usePage();
  const { refName, sliceName } = slice;
  if (refName !== sliceName) throw new UiError("sliceMismatch", "ListContainer: sliceName must be the same as refName");
  const { namesOfSlice } = sliceNamesOf(refName, sliceName);
  const [view, setView] = useState(type);
  const limitOfModel = useModelState(namesOfSlice, "limitOfModel");
  const sortOfModel = useModelState(namesOfSlice, "sortOfModel");
  const modelInsight = useModelState(namesOfSlice, "modelInsight");
  const modelListLoading = useModelState(namesOfSlice, "modelListLoading");
  const { queryState, loadFailure } = useListQuery({ slice, namesOfSlice, query, queryMap, sort, init });
  const listTools = useListTools({
    l,
    slice,
    namesOfSlice,
    setView,
    columns,
    actions,
    create,
    renderTemplate,
    renderView,
    modelListLoading,
  });
  const scopePath = useScreenScope({
    id: sliceName,
    kind: refName,
    items: () =>
      [...modelStateNow(namesOfSlice, "modelList")].map((item) => {
        const label = labelOf(ConstantRegistry.getDatabase(refName).full, item);
        return { id: item.id, ...(label ? { label } : {}) };
      }),
  });

  const modelLabel = dictLabel(l._, `${sliceName}.modelName`, refName);
  const RenderTitle = renderTitle ?? ((model: Full) => `${modelLabel} - ${model.id ? model.id : "New"}`);
  const renderViewAction = useViewActions<Full, Light>(slice, actions, viewInUrl && !!renderView, namesOfSlice);
  const modelDashboard = useListDashboard(renderDashboard, queryState);
  // Called, not mounted, as a type made in render remounts each render; a fixed `query` scopes it, so no maker.
  const queryMakerArgs = renderQueryMaker ? (
    renderQueryMaker()
  ) : query ? null : (
    <QueryMakerArgs slice={slice} state={queryState} />
  );
  return (
    <div className={cn("w-full p-4", className)} data-agent-scope={scopePath}>
      <ListToolbar
        count={modelInsight.count}
        create={create}
        l={l}
        limitOfModel={limitOfModel}
        listTools={listTools}
        modelLabel={modelLabel}
        modelListLoading={modelListLoading}
        namesOfSlice={namesOfSlice}
        query={query}
        queryState={queryState}
        renderTemplate={renderTemplate}
        slice={slice}
        sortOfModel={sortOfModel}
        title={title}
        tools={tools}
        view={view}
      />
      {query ? null : modelDashboard}
      {queryMakerArgs}
      {renderInsight?.({ insight: modelInsight })}
      {loadFailure ??
        (view === "card" ? (
          <DataCardList
            slice={slice}
            renderItem={renderItem ?? (() => null)}
            renderLoading={renderLoading}
            columns={columns}
            actions={actions}
            cardListClassName={cardListClassName}
          />
        ) : (
          <DataTableList columns={columns} slice={slice} actions={actions} />
        ))}
      <SliceEditModal slice={slice} renderTitle={RenderTitle} renderTemplate={renderTemplate} newForm />
      {/* One for the container, not one per row, so a record off the loaded page opens too. */}
      {renderView ? (
        <Model.ViewModal
          slice={slice}
          renderTitle={renderViewTitle === false ? undefined : (renderViewTitle ?? RenderTitle)}
          renderView={renderView}
          renderAction={viewActions ? renderViewAction : undefined}
        />
      ) : null}
    </div>
  );
}
