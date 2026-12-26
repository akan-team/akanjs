//* Part of the document's bootstrap script, for the time before any of the app's code runs: a server of another build
//* has none of the files this document names, so the page would stand there and answer nothing. It loads itself again,
//* once for each build, counted where `claimChunkReload` counts.
//? The module that failed is not always the one that is gone: an `error` says nothing of a file it imports.
export const goneScriptsSource = `
  var whenGone = function(e) {
    self.__AKAN_EARLY_INPUT__.stop();
    var entry = e.target.src;
    var urls = [entry];
    document.querySelectorAll('link[rel="modulepreload"]').forEach(function(link) { urls.push(link.href); });
    var isGone = false;
    urls.forEach(function(url) {
      fetch(url, { method: "HEAD", cache: "no-store" }).then(function(answer) {
        if (answer.status !== 404 || isGone) return;
        isGone = true;
        var name = "akan.rsc.chunkReloads";
        var reloaded = JSON.parse(sessionStorage.getItem(name) || "[]");
        if (reloaded.indexOf(entry) >= 0) return;
        sessionStorage.setItem(name, JSON.stringify(reloaded.concat(entry).slice(-32)));
        window.location.reload();
      }).catch(function() {});
    });
  };`;
