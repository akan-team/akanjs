export interface EarlyInputState {
  /** What a person did last, by the control it was done to; the event keeps the element itself as its `target`. */
  held: Map<Element, Event>;
  keep: (event: Event) => void;
  stop: () => void;
}

declare global {
  var __AKAN_EARLY_INPUT__: EarlyInputState | undefined;
}

/** What a person presses by itself, whichever of its pixels is hit. */
export const pressedControls =
  "a[href],area[href],button,input,select,textarea,label,summary,audio,video,[contenteditable]";

//* Part of the document's bootstrap script. Until React listens, it keeps a press the browser does nothing for, a field
//* that changed, and a submit of a form that names no `action`: the browser would answer that one by loading the page
//* again with every typed value in its URL. A link, a summary or a form with an `action` is left to the browser, and a
//* custom element to its own script. A press it keeps goes no further, so a listener outside React hears it once too.
//* A form whose action is a function React draws with a `javascript:` one, and it is kept as well: React would answer it
//* on a form it has drawn and not committed, and loses what the action sets if another part comes alive in between.
//* Firefox also switches on a control the page drew disabled when it was on before the reload; React would leave it so.
export const earlyInputSource = `
  var held = new Map();
  var keep = function(e) {
    var t = e.target;
    var by = t;
    var form = null;
    if (!t.closest || t.tagName.indexOf("-") > 0) return;
    if (e.type === "input" && !/^(?:INPUT|SELECT|TEXTAREA)$/.test(t.tagName)) return;
    if (e.type === "submit") form = t;
    if (e.type === "click") {
      var control = t.closest("${pressedControls}");
      by = t.closest('[tabindex="0"]') || t;
      if (control) {
        if (!/^(?:button|submit|image)$/.test(control.type) || control.hasAttribute("popovertarget")) return;
        by = control;
        if (by.type !== "button") form = by.form;
      }
    }
    if (form) {
      var goes = by.getAttribute("formaction");
      if (goes === null) goes = form.getAttribute("action");
      if ((goes !== null && !/^javascript:/.test(goes)) || form.getAttribute("method") === "dialog") return;
      e.preventDefault();
    }
    if (e.type !== "input") e.stopImmediatePropagation();
    if (e.type !== "input") held.delete(by);
    held.set(by, e);
  };
  var listen = function(change) {
    ["click", "input", "submit"].forEach(function(type) { self[change](type, keep, true); });
  };
  listen("addEventListener");
  var drawn = null;
  if (/Firefox/.test(navigator.userAgent) && (performance.getEntriesByType("navigation")[0] || {}).type !== "navigate") {
    drawn = new MutationObserver(function(changes) {
      changes.forEach(function(change) {
        if (change.target.disabled === false) change.target.disabled = true;
      });
    });
    drawn.observe(document, { subtree: true, attributeFilter: ["disabled"] });
  }
  self.__AKAN_EARLY_INPUT__ = {
    held: held,
    keep: keep,
    stop: function() {
      listen("removeEventListener");
      if (drawn) drawn.disconnect();
    }
  };
`;
