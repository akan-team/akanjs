type ChunkImport = (id: string) => Promise<unknown>;

const oneAtATime = (load: ChunkImport): ChunkImport => {
  let last: Promise<unknown> = Promise.resolve();
  return (id) => {
    const loaded = last.then(() => load(id));
    last = loaded.catch(() => undefined);
    return loaded;
  };
};

//? WebKit's module loader crashes the whole page before Safari 17 where two imports under way share a module. That is
//? also the release that knows `modulepreload`, which every other browser at the floor does.
export const chunkImportOf = (load: ChunkImport, rel = document.createElement("link").relList): ChunkImport =>
  rel.supports("modulepreload") ? load : oneAtATime(load);
