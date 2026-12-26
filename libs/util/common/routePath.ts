export class RoutePath {
  static under(path: string, base: string) {
    const at = path.indexOf(base);
    if (at < 0) return null;
    const rest = path.slice(at + base.length).split(/[?#]/)[0] ?? "";
    return rest === "" || rest.startsWith("/") ? rest : null;
  }

  static idUnder(path: string, base: string) {
    return RoutePath.under(path, base)?.split("/").filter(Boolean)[0];
  }
}
