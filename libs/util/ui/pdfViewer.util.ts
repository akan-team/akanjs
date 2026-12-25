//? pdf.js calls these unguarded on the page's side. Safari has them from 17.4 and 18, Chrome from 119 and 126. Its worker
//? is the `legacy` build, which brings its own.
export const fillPdfBuiltIns = () => {
  Promise.withResolvers ??= <Value>() => {
    let resolve: PromiseWithResolvers<Value>["resolve"] = () => undefined;
    let reject: PromiseWithResolvers<Value>["reject"] = () => undefined;
    const promise = new Promise<Value>((settle, fail) => {
      resolve = settle;
      reject = fail;
    });
    return { promise, resolve, reject };
  };
  URL.parse ??= (url, base) => {
    try {
      return new URL(url, base);
    } catch {
      return null;
    }
  };
};
