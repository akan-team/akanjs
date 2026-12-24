import {
  arraiedModel,
  type ByteStream,
  type ByteStreamSource,
  type Cls,
  type Dayjs,
  ENDPOINT_META,
  type EnumInstance,
  getNonArrayModel,
  isEnum,
  type PromiseOrObject,
} from "akanjs/base";
import { trimSlashes } from "akanjs/common";
import type {
  ConstantFieldType,
  ConstantFieldTypeInput,
  DocumentModel,
  FieldToValue,
  ParamFieldType,
  PlainTypeToFieldType,
  PurifiedModel,
  ServerArgModel,
  ServerReturnModel,
  UploadableClientArg,
} from "akanjs/constant";
import type { ServiceModel } from "akanjs/service";
import { ByteStreamAnswer } from "./byteStreamAnswer";
import { EndpointErrorContract } from "./endpointErrorContract";
import { type InternalArgCls, Ws } from "./internalArg";
import { SignalDeclarationError } from "./signalDeclarationError";
import type { ArgType, SignalOption, SrvMap } from "./types";

export type EndpointType = "query" | "mutation" | "pubsub" | "message";

export interface EndpointArgProps<Optional extends boolean = false> {
  nullable?: Optional;
  example?: string | number | boolean | Dayjs;
  /** The most items a list argument takes, 10,000 unless named; nested lists count too, and `Infinity` lifts it. */
  maxItems?: number;
}
export interface InternalArgProps<Optional extends boolean = false> {
  nullable?: Optional;
}

export interface ReturnInfo<Returns extends ConstantFieldTypeInput = any, Nullable extends boolean = false> {
  returnRef: Returns;
  arrDepth: number;
  enum?: EnumInstance;
  nullable?: Nullable;
}

export interface ArgInfo<ArgProps = any> {
  type: ArgType;
  name: string;
  argRef: ConstantFieldType;
  arrDepth: number;
  enum?: EnumInstance;
  option?: ArgProps;
}
export interface InternalArgInfo<Optional extends boolean = false> {
  argRef: InternalArgCls;
  option?: InternalArgProps<Optional>;
}
type WsArg = ReturnType<Ws["getArg"]>;
//? Identity, not assignability: an `any` argument or return would otherwise match everything.
type IsSame<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type NamesWs<InternalArgs extends any[]> = true extends {
  [K in keyof InternalArgs]: IsSame<NonNullable<InternalArgs[K]>, WsArg>;
}[number]
  ? true
  : false;
/** What a handler takes after its arguments: a `pubsub` that does not name `Ws` itself gets it last. */
export type ExecInternalArgs<ReqType extends EndpointType, InternalArgs extends any[]> = ReqType extends "pubsub"
  ? NamesWs<InternalArgs> extends true
    ? InternalArgs
    : [...InternalArgs, ws: WsArg]
  : InternalArgs;

type IsByteStream<Returns> = IsSame<Returns, typeof ByteStream>;
type ExecReturns<Returns> =
  IsByteStream<Returns> extends true ? ByteStreamSource : ServerReturnModel<FieldToValue<Returns>>;
type ClientReturnsOf<Returns> = IsByteStream<Returns> extends true ? Response : FieldToValue<Returns>;
/** A `ByteStream` is read once and never empty-handed, so the options that keep or omit an answer are not its. */
type StreamedOption<Returns> = IsByteStream<Returns> extends true ? { cache?: never; nullable?: false } : unknown;
type NotStreamed<Returns> =
  IsByteStream<Returns> extends true ? "a ByteStream is an HTTP answer: declare a query or a mutation" : unknown;

/** The client return of an endpoint whose `.exec()` is still missing. */
export interface ExecMissing {
  readonly execMissing: true;
}

export class EndpointInfo<
  ReqType extends EndpointType = EndpointType,
  Srvs extends { [key: string]: any } = { [key: string]: any },
  ArgNames extends string[] = any,
  Args extends any[] = any,
  InternalArgs extends any[] = any,
  ServerArgs extends any[] = any,
  Returns extends ConstantFieldTypeInput = ConstantFieldTypeInput,
  ClientReturns = never,
  ServerReturns = never,
  Nullable extends boolean = boolean,
> {
  readonly type: ReqType;
  readonly argNames: ArgNames = [] as unknown as ArgNames;
  readonly args: ArgInfo<EndpointArgProps<boolean>>[] = [];
  readonly internalArgs: InternalArgInfo<boolean>[] = [];
  readonly returns: ReturnInfo<Returns, Nullable>;
  readonly signalOption: SignalOption<Returns, Nullable, any>;
  execFn: ((...args: [...ServerArgs, ...InternalArgs]) => PromiseOrObject<any>) | null = null;
  static getArgInfo(
    type: ArgType,
    name: string,
    arg: ConstantFieldTypeInput,
    option?: EndpointArgProps<boolean>,
  ): ArgInfo {
    const [singleArg, arrDepth] = getNonArrayModel(arg as Cls);
    ByteStreamAnswer.refuseArg(name, singleArg);
    const maxItems = option?.maxItems;
    if (maxItems !== undefined && (!arrDepth || !(maxItems > 0)))
      throw new SignalDeclarationError(
        "invalidArgOption",
        `"${name}": maxItems is a positive number of items, for a list argument such as [ID]`,
      );
    const isArgEnum = isEnum(singleArg);
    const argRef = isArgEnum ? (singleArg as EnumInstance).type : singleArg;
    return {
      type,
      name,
      argRef: argRef as ConstantFieldType,
      arrDepth,
      enum: isArgEnum ? (singleArg as EnumInstance) : undefined,
      option,
    };
  }
  static getReturnInfo<
    Returns extends ConstantFieldTypeInput = ConstantFieldTypeInput,
    Nullable extends boolean = false,
  >(modelRef: Returns, signalOption: SignalOption<Returns, Nullable> = {}): ReturnInfo<Returns, Nullable> {
    const [singleReturn, arrDepth] = getNonArrayModel(modelRef as Cls);
    const isReturnEnum = isEnum(singleReturn);
    const returnRef = isReturnEnum ? (singleReturn as EnumInstance).type : singleReturn;
    return {
      returnRef: returnRef as Returns,
      arrDepth,
      enum: isReturnEnum ? (singleReturn as EnumInstance) : undefined,
      nullable: (signalOption.nullable ?? false) as Nullable,
    };
  }

  constructor(type: ReqType, returnRef: Returns, signalOption: SignalOption<Returns, Nullable> = {}) {
    EndpointErrorContract.assertDeclared(signalOption.errors);
    ByteStreamAnswer.assertDeclared(type, returnRef, signalOption);
    this.type = type;
    this.returns = EndpointInfo.getReturnInfo(returnRef, signalOption);
    this.signalOption = signalOption;
  }
  get defaultArgs(): InternalArgInfo<boolean>[] {
    //? A live slice's room runs the slice's own query, which takes the query helper right after its `.with()` arguments.
    if (this.type !== "pubsub" || this.signalOption.live) return [];
    return this.internalArgs.some(({ argRef }) => argRef === Ws) ? [] : [{ argRef: Ws }];
  }
  get lacksExec(): boolean {
    return !this.execFn && this.type !== "pubsub";
  }
  #addArg(type: ArgType, name: string, arg: ConstantFieldTypeInput, option?: EndpointArgProps<boolean>) {
    if (this.execFn) throw new SignalDeclarationError("handlerAlreadySet", "Query function is already set");
    if (type !== "body" && type !== "search" && this.args.at(-1)?.option?.nullable)
      throw new SignalDeclarationError("nullableLastArg", "Last argument is nullable");
    this.argNames.push(name);
    this.args.push(EndpointInfo.getArgInfo(type, name, arg, option));
  }
  param<
    ArgName extends string,
    Arg extends ParamFieldType,
    _ClientArg = FieldToValue<Arg>,
    _ServerArg = ServerArgModel<_ClientArg>,
  >(name: string, arg: Arg, option?: Omit<EndpointArgProps, "nullable">) {
    this.#addArg("param", name, arg, option);
    return this as unknown as EndpointInfo<
      ReqType,
      Srvs,
      [...ArgNames, ArgName],
      [...Args, arg: _ClientArg],
      InternalArgs,
      [...ServerArgs, arg: _ServerArg],
      Returns,
      ClientReturns,
      ServerReturns,
      Nullable
    >;
  }
  body<
    ArgName extends string,
    ExplicitType = unknown,
    Arg extends ConstantFieldTypeInput = PlainTypeToFieldType<ExplicitType>,
    Optional extends boolean = false,
    _ArgType = unknown extends ExplicitType ? FieldToValue<Arg> : ExplicitType,
    _ClientArg = UploadableClientArg<PurifiedModel<_ArgType>>,
    _ServerArg = ServerArgModel<_ArgType>,
  >(name: ArgName, arg: Arg, option?: EndpointArgProps<Optional>) {
    this.#addArg("body", name, arg, option);
    return this as unknown as EndpointInfo<
      ReqType,
      Srvs,
      [...ArgNames, ArgName],
      Optional extends true ? [...Args, arg?: _ClientArg | null] : [...Args, arg: _ClientArg],
      InternalArgs,
      [...ServerArgs, arg: _ServerArg | (Optional extends true ? undefined : never)],
      Returns,
      ClientReturns,
      ServerReturns,
      Nullable
    >;
  }
  room<
    ArgName extends string,
    ExplicitType = unknown,
    Arg extends ConstantFieldTypeInput = PlainTypeToFieldType<ExplicitType>,
    _ArgType = unknown extends ExplicitType ? FieldToValue<Arg> : ExplicitType,
    _ClientArg = PurifiedModel<_ArgType>,
    //? A room arg is also what server code passes when it publishes, so it accepts any Uint8Array.
    _ServerArg = DocumentModel<_ArgType>,
  >(name: string, arg: Arg, option?: Omit<EndpointArgProps, "nullable">) {
    this.#addArg("room", name, arg, option);
    return this as unknown as EndpointInfo<
      ReqType,
      Srvs,
      [...ArgNames, ArgName],
      [...Args, arg: _ClientArg],
      InternalArgs,
      [...ServerArgs, arg: _ServerArg],
      Returns,
      ClientReturns,
      ServerReturns,
      Nullable
    >;
  }
  msg<
    ArgName extends string,
    ExplicitType = unknown,
    Arg extends ConstantFieldTypeInput = PlainTypeToFieldType<ExplicitType>,
    Optional extends boolean = false,
    _ArgType = unknown extends ExplicitType ? FieldToValue<Arg> : ExplicitType,
    _ClientArg = PurifiedModel<_ArgType>,
    _ServerArg = ServerArgModel<_ArgType>,
  >(name: string, arg: Arg, option?: EndpointArgProps<Optional>) {
    this.#addArg("msg", name, arg, option);
    return this as unknown as EndpointInfo<
      ReqType,
      Srvs,
      [...ArgNames, ArgName],
      Optional extends true ? [...Args, arg?: _ClientArg | null] : [...Args, arg: _ClientArg],
      InternalArgs,
      [...ServerArgs, arg: _ServerArg | (Optional extends true ? undefined : never)],
      Returns,
      ClientReturns,
      ServerReturns,
      Nullable
    >;
  }
  search<
    ArgName extends string,
    ExplicitType = unknown,
    Arg extends ConstantFieldTypeInput = PlainTypeToFieldType<ExplicitType>,
    _ArgType = unknown extends ExplicitType ? FieldToValue<Arg> : ExplicitType,
    _ClientArg = PurifiedModel<_ArgType>,
    _ServerArg = ServerArgModel<_ArgType>,
  >(name: string, arg: Arg, option?: Omit<EndpointArgProps, "nullable">) {
    this.#addArg("search", name, arg, { ...option, nullable: true });
    return this as unknown as EndpointInfo<
      ReqType,
      Srvs,
      [...ArgNames, ArgName],
      [...Args, arg?: _ClientArg | null],
      InternalArgs,
      [...ServerArgs, arg: _ServerArg | undefined],
      Returns,
      ClientReturns,
      ServerReturns,
      Nullable
    >;
  }
  _addArgs(args: ArgInfo<EndpointArgProps<boolean>>[]) {
    for (const arg of args) {
      const argRef = arraiedModel(arg.enum ?? arg.argRef, arg.arrDepth);
      switch (arg.type) {
        case "param":
          this.param(arg.name, argRef as ParamFieldType, arg.option);
          break;
        case "body":
          this.body(arg.name, argRef, arg.option);
          break;
        case "search":
          this.search(arg.name, argRef, arg.option);
          break;
        case "room":
          this.room(arg.name, argRef, arg.option);
          break;
        case "msg":
          this.msg(arg.name, argRef, arg.option);
          break;
        default:
          throw new SignalDeclarationError("invalidArgType", `Invalid argument type: ${arg.type}`);
      }
    }
    return this;
  }
  with<ArgType, Optional extends boolean = false>(
    argRef: InternalArgCls<ArgType>,
    option?: InternalArgProps<Optional>,
  ) {
    if (this.execFn) throw new SignalDeclarationError("handlerAlreadySet", "Query function is already set");
    this.internalArgs.push({ argRef, option });
    return this as unknown as EndpointInfo<
      ReqType,
      Srvs,
      ArgNames,
      Args,
      [...InternalArgs, arg: NonNullable<ArgType> | (Optional extends true ? null : never)],
      ServerArgs,
      Returns,
      ClientReturns,
      ServerReturns,
      Nullable
    >;
  }
  // Not `_addArgs` (it routes `search` back to `.search()`) nor `.room()` (it refuses a non-last nullable, which a
  // positional room array does not need); nullability is kept so an absent optional argument still deserializes.
  _addRoomArgs(args: ArgInfo<EndpointArgProps<boolean>>[]) {
    for (const arg of args) {
      this.argNames.push(arg.name);
      this.args.push({ ...arg, type: "room" });
    }
    return this;
  }
  _addInternalArgs(args: InternalArgInfo<boolean>[]) {
    for (const arg of args) this.with(arg.argRef, arg.option);
    return this;
  }
  exec<
    ExecFn extends (
      this: Srvs,
      ...args: [...ServerArgs, ...ExecInternalArgs<ReqType, InternalArgs>]
    ) => ReqType extends "pubsub"
      ? Promise<void> | void
      : PromiseOrObject<ExecReturns<Returns> | (Nullable extends true ? null | undefined : never)>,
  >(
    execFn: ExecFn,
  ): EndpointInfo<
    ReqType,
    Srvs,
    ArgNames,
    Args,
    InternalArgs,
    ServerArgs,
    Returns,
    ClientReturnsOf<Returns>,
    ReturnType<ExecFn>,
    Nullable
  > {
    if (this.execFn) throw new SignalDeclarationError("handlerAlreadySet", "Query function is already set");
    this.execFn = execFn as unknown as (...args: [...ServerArgs, ...InternalArgs]) => PromiseOrObject<any>;
    return this as unknown as EndpointInfo<
      ReqType,
      Srvs,
      ArgNames,
      Args,
      InternalArgs,
      ServerArgs,
      Returns,
      ClientReturnsOf<Returns>,
      ReturnType<ExecFn>,
      Nullable
    >;
  }

  getPath(key: string) {
    if (this.signalOption.path) return `${this.signalOption.path.startsWith("/") ? "" : "/"}${this.signalOption.path}`;
    else
      return `/${[
        this.signalOption.name ?? key,
        ...this.args.filter((arg) => arg.type === "param").map((arg) => `:${arg.name}`),
      ].join("/")}`;
  }

  /** The route the server mounts, below the global prefix; the fetch client is handed it to call the same one. */
  getRoutePath(key: string, defaultPrefix?: string) {
    return `${EndpointInfo.resolveServicePrefix(this.signalOption.prefix, defaultPrefix)}${this.getPath(key)}`;
  }

  static metaOf(endpointCls: { [ENDPOINT_META]?: unknown }): { [key: string]: EndpointInfo } {
    return (endpointCls[ENDPOINT_META] ?? {}) as { [key: string]: EndpointInfo };
  }

  static entriesOf(endpointCls: { [ENDPOINT_META]?: unknown }): [string, EndpointInfo][] {
    return Object.entries(EndpointInfo.metaOf(endpointCls));
  }

  static resolveServicePrefix(prefix: false | string | undefined, defaultPrefix?: string): string {
    if (prefix === false || prefix === "") return "";
    const resolved = prefix ?? defaultPrefix;
    if (!resolved) return "";
    const trimmed = trimSlashes(resolved.trim());
    return trimmed ? `/${trimmed}` : "";
  }
}

export type BuildEndpoint<SrvModule extends ServiceModel = ServiceModel> = {
  query: <Returns extends ConstantFieldTypeInput = ConstantFieldTypeInput, Nullable extends boolean = false>(
    returnRef: Returns,
    signalOption?: SignalOption<Returns, Nullable> & StreamedOption<Returns>,
  ) => EndpointInfo<"query", SrvMap<SrvModule>, [], [], [], [], Returns, ExecMissing, never, Nullable>;
  mutation: <Returns extends ConstantFieldTypeInput = ConstantFieldTypeInput, Nullable extends boolean = false>(
    returnRef: Returns,
    signalOption?: SignalOption<Returns, Nullable> & StreamedOption<Returns>,
  ) => EndpointInfo<"mutation", SrvMap<SrvModule>, [], [], [], [], Returns, ExecMissing, never, Nullable>;
  pubsub: <Returns extends ConstantFieldTypeInput = ConstantFieldTypeInput, Nullable extends boolean = false>(
    returnRef: Returns & NotStreamed<Returns>,
    signalOption?: SignalOption<Returns, Nullable>,
  ) => EndpointInfo<"pubsub", SrvMap<SrvModule>, [], [], [], [], Returns, ExecMissing, never, Nullable>;
  message: <Returns extends ConstantFieldTypeInput = ConstantFieldTypeInput, Nullable extends boolean = false>(
    returnRef: Returns & NotStreamed<Returns>,
    signalOption?: SignalOption<Returns, Nullable>,
  ) => EndpointInfo<"message", SrvMap<SrvModule>, [], [], [], [], Returns, ExecMissing, never, Nullable>;
};

export const buildEndpoint = {
  query: <Returns extends ConstantFieldTypeInput, Nullable extends boolean = false>(
    returnRef: Returns,
    signalOption?: SignalOption<Returns, Nullable>,
  ) => new EndpointInfo("query", returnRef, signalOption),
  mutation: <Returns extends ConstantFieldTypeInput, Nullable extends boolean = false>(
    returnRef: Returns,
    signalOption?: SignalOption<Returns, Nullable>,
  ) => new EndpointInfo("mutation", returnRef, signalOption),
  pubsub: <Returns extends ConstantFieldTypeInput, Nullable extends boolean = false>(
    returnRef: Returns,
    signalOption?: SignalOption<Returns, Nullable>,
  ) => new EndpointInfo("pubsub", returnRef, signalOption),
  message: <Returns extends ConstantFieldTypeInput, Nullable extends boolean = false>(
    returnRef: Returns,
    signalOption?: SignalOption<Returns, Nullable>,
  ) => new EndpointInfo("message", returnRef, signalOption),
} as unknown as BuildEndpoint<any>;

export type EndpointBuilder<SrvModule extends ServiceModel = ServiceModel> = (builder: BuildEndpoint<SrvModule>) => {
  [key: string]: EndpointInfo;
};

type EndpointInfoEmptyParts = {
  reqType: never;
  srvs: never;
  argNames: never;
  args: never;
  internalArgs: never;
  serverArgs: never;
  returnRef: never;
  clientReturns: never;
  serverReturns: never;
  nullable: never;
};
type EndpointClientReturns<ReqType, Returns, ClientReturns> =
  IsSame<ClientReturns, ExecMissing> extends true
    ? ReqType extends "pubsub"
      ? FieldToValue<Returns>
      : ClientReturns
    : ClientReturns;
export type EndpointInfoParts<E> =
  E extends EndpointInfo<
    infer ReqType,
    infer Srvs,
    infer ArgNames,
    infer Args,
    infer InternalArgs,
    infer ServerArgs,
    infer Returns,
    infer ClientReturns,
    infer ServerReturns,
    infer Nullable
  >
    ? {
        reqType: ReqType;
        srvs: Srvs;
        argNames: ArgNames;
        args: Args;
        internalArgs: InternalArgs;
        serverArgs: ServerArgs;
        returnRef: Returns;
        clientReturns: EndpointClientReturns<ReqType, Returns, ClientReturns>;
        serverReturns: ServerReturns;
        nullable: Nullable;
      }
    : EndpointInfoEmptyParts;
export type EndpInfoReqType<E> = EndpointInfoParts<E>["reqType"];
export type EndpInfoSrvs<E> = EndpointInfoParts<E>["srvs"];
export type EndpInfoArgNames<E> = EndpointInfoParts<E>["argNames"];
export type EndpInfoArgs<E> = EndpointInfoParts<E>["args"];
export type EndpInfoInternalArgs<E> = EndpointInfoParts<E>["internalArgs"];
export type EndpInfoServerArgs<E> = EndpointInfoParts<E>["serverArgs"];
export type EndpInfoReturnRef<E> = EndpointInfoParts<E>["returnRef"];
export type EndpInfoClientReturns<E> = EndpointInfoParts<E>["clientReturns"];
export type EndpInfoServerReturns<E> = EndpointInfoParts<E>["serverReturns"];
export type EndpInfoNullable<E> = EndpointInfoParts<E>["nullable"];

type KeyLackingExec<EInfoObj> = {
  [K in keyof EInfoObj]: IsSame<EndpInfoClientReturns<EInfoObj[K]>, ExecMissing> extends true ? K : never;
}[keyof EInfoObj];
/** Refuses a builder that returns a `query`, `mutation` or `message` with no `.exec()`, naming its key. */
export type RequireExec<Builder> = Builder extends (...args: any) => infer EInfoObj
  ? [KeyLackingExec<EInfoObj>] extends [never]
    ? unknown
    : { [K in KeyLackingExec<EInfoObj> & string as `${K} has no .exec()`]: never }
  : unknown;
