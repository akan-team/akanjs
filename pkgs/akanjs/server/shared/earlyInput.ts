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
      if (form.hasAttribute("action") || by.hasAttribute("formaction") || form.getAttribute("method") === "dialog") return;
      e.preventDefault();
    }
    if (e.type !== "input") e.stopImmediatePropagation();
    held.delete(by);
    held.set(by, e);
  };
  var listen = function(change) {
    ["click", "input", "submit"].forEach(function(type) { self[change](type, keep, true); });
  };
  listen("addEventListener");
  self.__AKAN_EARLY_INPUT__ = {
    held: held,
    keep: keep,
    stop: function() { listen("removeEventListener"); }
  };
`;
