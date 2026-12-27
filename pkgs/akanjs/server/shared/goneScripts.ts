//* Part of a document's first script, for the time before any of the app's code runs: a server of another build has none
//* of the files this document names, so the page would stand there and answer nothing, and one of the browser build stay
//* blank. It loads itself again, once for each build, counted where `claimChunkReload` counts.
//? A link pressed while the server is asked wins, as a reload would call that page off. Safari then holds this one as it
//? is, so it asks again when the person comes back.
//? The module that failed is not always the one that is gone: an `error` says nothing of a file it imports.
export const goneScriptsSource = `
  var whenGone = function(e) {
    if (self.__AKAN_EARLY_INPUT__) self.__AKAN_EARLY_INPUT__.stop();
    var entry = e.target.src;
    var urls = [entry];
    var isOver = false;
    var ask = function(url) {
      fetch(url, { method: "HEAD", cache: "no-store" }).then(function(answer) {
        if (answer.status !== 404 || isOver) return;
        isOver = true;
        var name = "akan.rsc.chunkReloads";
        var reloaded = JSON.parse(sessionStorage.getItem(name) || "[]");
        if (reloaded.indexOf(entry) >= 0) return;
        sessionStorage.setItem(name, JSON.stringify(reloaded.concat(entry).slice(-32)));
        window.location.reload();
      }).catch(function() {});
    };
    document.querySelectorAll('link[rel="modulepreload"]').forEach(function(link) { urls.push(link.href); });
    ["beforeunload", "pagehide"].forEach(function(type) { self.addEventListener(type, function() { isOver = true; }); });
    self.addEventListener("pageshow", function(back) {
      if (!back.persisted) return;
      isOver = false;
      urls.forEach(ask);
    });
    urls.forEach(ask);
  };`;
