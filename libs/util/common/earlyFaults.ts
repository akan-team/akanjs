export interface EarlyFaults {
  list: Event[];
  isTaken: boolean;
  openedAt?: number;
}

//? Runs in the page's head, before any bundle: it holds what breaks until `FaultWatch` takes over, and speaks for a page whose bundle never came. React escapes what an inline script holds, so it is written without quotes, `<`, `>` and `&`.
export const earlyFaultsScript = (reportPath: string) => `(function () {
  const held = { list: [], isTaken: false, openedAt: Date.now() };
  self.__earlyFaults = held;
  function keep(event) { if (!held.isTaken) if (held.list.length !== 20) held.list.push(event); }
  addEventListener(\`error\`, keep, true);
  addEventListener(\`unhandledrejection\`, keep);
  addEventListener(\`load\`, function () {
    setTimeout(function () {
      if (held.isTaken) return;
      if (document.visibilityState === \`hidden\`) return;
      const first = held.list.map(function (event) { return event.error || event.reason; }).find(function (one) { return one?.stack; });
      const isFileLost = held.list.some(function (event) { return !!(event.target?.src || event.target?.href); });
      const message = first?.message ?? (isFileLost ? \`Failed to load file\` : \`\`);
      const fault = { kind: \`stalled\`, name: String(first?.name ?? \`\`), message: String(message), code: String(first?.stack ?? \`\`).slice(0, 2000) };
      fetch(\`${reportPath}\`, {
        method: \`POST\`,
        keepalive: true,
        headers: { [\`content-type\`]: \`application/json\` },
        body: JSON.stringify({ faultList: [{ ...fault, openedAt: new Date(held.openedAt) }] }),
      }).catch(function () {});
    }, 25000);
  });
})();`;
