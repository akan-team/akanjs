//* The `@types/bun` a workspace needs on the Bun 1.5 floor: 1.4 types miss `BuildConfig.development`, and the typed lint
//* pass then flags every `await expect(...).rejects`.
export class TypesBunFloor {
  static readonly name = "@types/bun";
  static readonly range = "^1.5.0";

  static isBelow(range: string | undefined) {
    const [, major, minor] = range?.match(/(\d+)\.(\d+)/) ?? [];
    if (major === undefined || minor === undefined) return false;
    return Number(major) < 1 || (Number(major) === 1 && Number(minor) < 5);
  }

  static raise(packageJson: { dependencies?: Record<string, string>; devDependencies?: Record<string, string> }) {
    let raised = false;
    for (const field of [packageJson.dependencies, packageJson.devDependencies]) {
      if (!field || !TypesBunFloor.isBelow(field[TypesBunFloor.name])) continue;
      field[TypesBunFloor.name] = TypesBunFloor.range;
      raised = true;
    }
    return raised;
  }
}
