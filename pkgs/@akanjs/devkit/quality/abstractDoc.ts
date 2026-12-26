export class AbstractDoc {
  static readonly suffix = ".abstract.md";
  static readonly maxLines = 300;

  static isAbstractPath(filePath: string) {
    return filePath.endsWith(AbstractDoc.suffix);
  }
  static lineCountOf(content: string) {
    return content.split(/\r?\n/).length - (content.endsWith("\n") ? 1 : 0);
  }
}
