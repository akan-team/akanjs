declare global {
  var __AKAN_SHOW_PARTS__: (() => void) | undefined;
}

const pauseMs = 20;
//? An answer that keeps dripping never pauses. One that has come is read before this: a page of 1,750 elements takes 412ms
//? at most, at a sixth of a desktop's speed.
const holdMs = 500;

//* Part of the document's bootstrap script. React's own scripts put a late part of the page in place: `$RC` only lists
//* it in `$RB`, and `$RV` shows what is listed a frame later, or 300ms after the last paint so that parts coming one by
//* one do not jump. `__AKAN_SHOW_PARTS__` shows them at once, for when no other part follows or React is about to start.
//? `$RS` fills a hole inside a part that is still hidden and throws where either is gone from the document. React
//? assigns it as it writes the first one, so the setter is there before it.
//? The page's modules are preloaded in the head. Started while the rest of the page is still being read, they run ahead of
//? it on a slow processor and the content that has come waits for them; `whenPaused` starts them once reading stops, or
//? after `holdMs`.
export const streamedPartsSource = `
  var hasLatePart = function(){ return !!document.querySelector('template[id^="B:"]'); };
  var whenPaused = function(run, read, until){
    var now = document.getElementsByTagName("*").length;
    if (now === read || performance.now() >= until) run();
    else setTimeout(whenPaused, ${pauseMs}, run, now, until || performance.now() + ${holdMs});
  };
  self.__AKAN_SHOW_PARTS__ = function(){
    if (self.$RB && self.$RB.length && self.$RV) self.$RV(self.$RB);
  };
  var fill;
  Object.defineProperty(self, "$RS", {
    configurable: true,
    get: function(){ return fill; },
    set: function(react){
      fill = function(id, hole){
        var part = document.getElementById(id);
        if (part && document.getElementById(hole)) react(id, hole);
        else if (part) part.remove();
      };
    }
  });
`;
