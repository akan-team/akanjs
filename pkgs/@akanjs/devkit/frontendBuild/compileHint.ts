//? Chrome compiles a script of 30 KB or more off the main thread as it downloads, but passes over most of its functions,
//? and compiles each on the main thread when it is first called. This comment on the first line has it compile them all.
export class CompileHint {
  static readonly comment = "//# allFunctionsCalledOnLoad\n";
  static readonly #streamedFrom = 30 * 1024;

  static async write(files: Iterable<string>): Promise<void> {
    await Promise.all(
      [...files].map(async (file) => {
        const script = Bun.file(file);
        if (!file.endsWith(".js") || script.size < CompileHint.#streamedFrom) return;
        const source = await script.text();
        if (!source.startsWith(CompileHint.comment)) await Bun.write(file, `${CompileHint.comment}${source}`);
      }),
    );
  }
}
