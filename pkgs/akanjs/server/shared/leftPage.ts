//* Part of a document's first script. WebKit goes on evaluating the modules of a page that was reloaded or left while it
//* was starting, and there `globalThis` is the page that came after: what such a module keeps on it, a router or a store,
//* the new page would take for its own, though none of its timers ever fires. Once it is unloaded it keeps them on nothing.
//? Not on `pagehide`: what the page saves as it is left runs then. An `unload` listener costs a page its place in the
//? back/forward cache, so it is added only when the browser has said that the page is not kept.
export const leftPageSource = `
  self.addEventListener("pagehide", function(e) {
    if (!e.persisted) self.addEventListener("unload", function() { self.globalThis = {}; });
  });
`;
