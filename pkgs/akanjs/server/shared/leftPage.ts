//* Part of a document's first script. WebKit goes on evaluating the modules of a page that was reloaded or left while it
//* was starting, and there `globalThis` is the page that came after: what such a module keeps on it, a router or a store,
//* the new page would take for its own, though none of its timers ever fires. Once its document is out of the window, it
//* keeps them on nothing.
//? Asked at each read, not told by an event: WebKit sends neither `pagehide` nor `unload` to a page left before its `load`.
export const leftPageSource = `
  (function(page, kept, gone) {
    Object.defineProperty(self, "globalThis", {
      configurable: true,
      get: function() { return page.defaultView ? kept : gone; },
      set: function(value) { if (page.defaultView) kept = value; }
    });
  })(document, self, {});
`;
