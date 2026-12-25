//? A module may be called `card`, `link` or `load`, names the scaffold's own components or its imports have as well.
export const ownImportOf = (model: string, beside: readonly string[]) => {
  const own = beside.includes(model) ? `${model}Module` : model;
  return { own, specifier: own === model ? model : `${model} as ${own}` };
};
