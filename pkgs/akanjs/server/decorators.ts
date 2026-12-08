import { AkanError } from "akanjs/base";

// Kept for `libs/util` storage adaptors' `@Try`; new code follows the adaptor rule (catch → logger.error → null).

type DecoratedInstance = {
  logger?: { warn?: (message: string) => void };
  __database?: { transaction?: <T>(fn: () => Promise<T>) => Promise<T> };
  __databaseModel?: { __database?: { transaction?: <T>(fn: () => Promise<T>) => Promise<T> } };
  database?: { transaction?: <T>(fn: () => Promise<T>) => Promise<T> };
  connection?: { transaction?: <T>(fn: () => Promise<T>) => Promise<T> };
};

type Method = (this: unknown, ...args: unknown[]) => unknown;

/**
 * Bun picks the decorator mode from the tsconfig of the folder it runs in, not the file's: run from a folder without
 * one, a method decorator gets the standard `(method, context)` instead of `(target, key, descriptor)`. These take both.
 */
export type MethodWrapDecorator = {
  (target: unknown, key: string | symbol, descriptor: PropertyDescriptor): PropertyDescriptor;
  <T extends (...args: never[]) => unknown>(method: T, context: ClassMethodDecoratorContext): T;
};

const wrapMethod = (wrap: (origin: Method, key: string) => Method): MethodWrapDecorator =>
  ((first: unknown, second: unknown, descriptor?: PropertyDescriptor) => {
    if (descriptor === undefined && typeof second === "object" && second !== null && "kind" in second)
      return wrap(first as Method, String((second as ClassMethodDecoratorContext).name));
    const legacy = descriptor as PropertyDescriptor;
    legacy.value = wrap(legacy.value as Method, String(second));
    return legacy;
  }) as MethodWrapDecorator;

/** Method decorator that catches errors and logs a warning instead of throwing. */
export const Try = (): MethodWrapDecorator =>
  wrapMethod(
    (origin, key) =>
      async function (this: unknown, ...args: unknown[]) {
        try {
          return await origin.apply(this, args);
        } catch (e) {
          (this as DecoratedInstance).logger?.warn?.(`${key} action error return: ${e}`);
        }
      },
  );

/** @deprecated Wrap the body in `this.transaction(async () => …)`, which every service has. */
export const Transaction = (): MethodWrapDecorator =>
  wrapMethod(
    (origin, key) =>
      async function (this: unknown, ...args: unknown[]) {
        const instance = this as DecoratedInstance;
        const database =
          instance.__database ?? instance.__databaseModel?.__database ?? instance.database ?? instance.connection;
        if (!database?.transaction)
          throw new AkanError("invalidConfig", `No transactional database in function ${key}`);
        return await database.transaction(async () => await origin.apply(this, args));
      },
  );
