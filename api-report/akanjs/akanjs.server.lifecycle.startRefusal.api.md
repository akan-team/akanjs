# `akanjs/server/lifecycle/startRefusal`

Generated from the declaration emit by `bun run api:report`. Do not edit it by hand.

```ts
/** @internal */
export interface StartFailure {
    message: string;
    name: string;
    stack: string;
    codes: (null | string)[];
    envFile?: string;
}

/** @internal */
export declare class StartRefusal {
    static readonly envFileKey = "akan.serverEnv.loading";
    static readonly read: (error: unknown) => StartFailure;
    static messageOf(failure: ToldFailure, env?: NodeJS.ProcessEnv): null | string;
    static mayPass({ codes }: ToldFailure): boolean;
}
```

## Referenced, not exported

The declarations above name these, and no entry point exports them.

```ts
type ToldFailure = Pick<StartFailure, "message"> & Partial<StartFailure>;
```
