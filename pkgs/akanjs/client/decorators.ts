import { isRecord, Logger } from "akanjs/common";
import { msg } from "./useClient";

interface ToastProps {
  root?: string;
  duration?: number;
}
type ToastMethod = (this: unknown, ...args: unknown[]) => unknown;

/**
 * Toasts `<root>.<key>-loading` / `-success` around the method; an error is toasted and logged, not rethrown.
 * Takes both the legacy `(target, key, descriptor)` call and the standard `(method, context)` one, which Bun uses when
 * the folder it runs in has no tsconfig.
 */
export const Toast = ({ root, duration = 3 }: ToastProps = {}) => {
  const wrap = (origin: ToastMethod, key: string) =>
    async function (this: unknown, ...args: unknown[]) {
      try {
        msg.loading(`${root ? `${root}.` : ""}${key}-loading` as any, { key, duration });
        const result = await origin.apply(this, args);
        msg.success(`${root ? `${root}.` : ""}${key}-success` as any, { key, duration });
        return result;
      } catch (err) {
        const errKey = isRecord(err) && typeof err.message === "string" ? err.message : String(err);
        msg.error(errKey as any, { key, duration });
        Logger.error(`${key} action error return: ${err}`);
      }
    };
  return ((first: unknown, second: unknown, descriptor?: PropertyDescriptor) => {
    if (descriptor === undefined && typeof second === "object" && second !== null && "kind" in second)
      return wrap(first as ToastMethod, String((second as ClassMethodDecoratorContext).name));
    const legacy = descriptor as PropertyDescriptor;
    legacy.value = wrap(legacy.value as ToastMethod, String(second));
    return legacy;
  }) as {
    (target: unknown, key: string | symbol, descriptor: PropertyDescriptor): PropertyDescriptor;
    <T extends (...args: never[]) => unknown>(method: T, context: ClassMethodDecoratorContext): T;
  };
};
