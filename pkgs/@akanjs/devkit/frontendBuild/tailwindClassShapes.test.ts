import { describe, expect, test } from "bun:test";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { loadTailwindDesign } from "../test/tailwindDesign";
import { tempDirs } from "../test/testHelpers";
import { CssCandidateCache } from "./cssCandidateCache";

const makeTempRoot = tempDirs("akan-tailwind-shapes-");

const design = await loadTailwindDesign();

const compiled = (classes: string[]) => {
  const css = design.candidatesToCss(classes);
  return classes.filter((_, index) => css[index] !== null);
};

const missedOf = async (classes: string[]) => {
  const dir = await makeTempRoot();
  const file = path.join(dir, "probe.tsx");
  await writeFile(file, `export const Probe = () => <div className="${classes.join(" ")}" />;`);
  const found = new Set(await new CssCandidateCache(path.join(dir, "cache.json")).candidatesFor(file));
  return classes.filter((className) => !found.has(className));
};

// One class per way of writing one, from the 3,214 classes on Tailwind's documentation pages (4.3).
const documented = `
  h-2 blur -mb-4 flex! h-1.5 h-1/2 w-2xl -m-0.5 -my-px sm:p-6 2xl:p-8 md:flex tab-[1] sm:w-1/2 -left-6/5 md:-ml-24
  to-50% from-10% via-30% font-stretch-125% mask-b-from-20% mask-radial-to-85% mask-x-from-70% from-10%! md:to-90%
  *:mb-4 *:border *:py-0.5 *:mb-[5cqw] *:last:pb-0 last:*:pb-0 @sm:*:mb-8 *:*:first:size-9 sm:*:*:first:w-full
  *:*:first:inset-ring-black/5 **:data-avatar:size-12 **:data-avatar:rounded-full dark:*:bg-sky-500/10 hover:*:p-2
  **:font-bold **:[&>p]:p-1 *:data-[state=open]:p-2 data-[state=open]:*:p-2
  @container @container/main @sm:flex @sm:mx-0 @sm:-mb-8 @sm/main:flex-col @[34rem]:hidden @min-[475px]:flex-row
  @sm:@max-md:flex-col md:@lg:p-1 dark:@min-md:@max-lg:p-1 hover:@container
  ml-[50%] h-[200px] mb-[-5cqw] sm:ml-[-2px] aspect-[7/9] aspect-[1.333] inset-x-[-5%] left-[calc(5%-2px)]
  py-[calc(--spacing(4)-1px)] max-h-[calc(100dvh-(--spacing(6)))] last:pe-[calc(100%-21.5rem)]
  rounded-[calc(var(--radius-xl)-1px)] text-lg/7 sm:text-base/7 text-sm/[1.5] text-sm/(--line)
  bg-[Field] bg-[#316ff6] bg-red-500! hover:bg-red-600/50! ring-black/2.5 dark:text-white/12.5 bg-pink-500/[71.37%]
  bg-(--bg-color) hover:bg-(--bg-color-hover) text-(color:--my-var) bg-cyan-400/(--my-alpha-value)
  bg-(--x,var(--y)) bg-(--x,--spacing(4)) w-(--a,calc(1px+(2px*3)))
  bg-linear-to-r/hsl bg-linear-to-r/[in_oklch] bg-radial-[at_25%_25%] bg-size-[8px_8px] mask-size-[50%_66%]
  bg-position-[center_-100px] mask-position-[30%_50%,70%_50%] bg-[url(/img/clouds.svg)] bg-[url('/what_a_rush.png')]
  bg-[light-dark(var(--color-white),var(--color-gray-950))] rotate-[0.75_1_0.75_45deg] transition-[opacity,scale]
  transform-[rotate(-90deg)_translate(50%)] text-shadow-[0px_5px_0px_var(--tw-text-shadow-color)]
  grid-cols-[1fr_auto] grid-cols-[repeat(2,56px)] grid-cols-[24rem_2.5rem_minmax(0,1fr)] font-features-['smcp','onum']
  after:content-['*'] after:content-['_↗'] before:content-['Hello\\_World'] before:content-['['] after:content-[']']
  before:content-[attr(before)] md:before:content-['Desktop']
  [--gutter-width:1rem] lg:[--gutter-width:2rem] [mask-type:luminance] hover:[mask-type:alpha]
  [--checkered-bg:--alpha(var(--color-gray-950)/10%)] [@supports(display:grid)]:grid supports-[display:grid]:grid
  [&_p]:mt-4 [&.is-dragging]:active:cursor-grabbing lg:[&:nth-child(-n+3)]:hover:underline
  [&>[data-active]+span]:text-blue-600 peer-[:nth-of-type(3)_&]:block peer-[.is-dirty]:peer-required:block
  nth-3:underline nth-[3n+1]:mx-7 group-has-[a]:block group-[.is-published]:block group-hover/item:visible
  data-[size=large]:p-8 aria-[sort=descending]:bg-[url('/img/up-arrow.svg')] min-[320px]:text-center
  max-[600px]:bg-sky-300 md:max-lg:flex dark:lg:data-current:hover:bg-indigo-600 motion-safe:hover:-translate-x-0.5
`
  .trim()
  .split(/\s+/);

describe("the classes Tailwind documents", () => {
  test("each class of the table is one Tailwind compiles", () => {
    expect(compiled(documented)).toEqual(documented);
  });

  test("each is read whole from a source file", async () => {
    expect(await missedOf(documented)).toEqual([]);
  });
});

describe("the classes and variants of the installed Tailwind", () => {
  test("every class it lists is read whole", async () => {
    const classes = design.getClassList().map(([className]) => className);
    expect(classes.length).toBeGreaterThan(20_000);
    expect(await missedOf(classes)).toEqual([]);
  });

  test("every variant it lists is read whole, alone and behind another one", async () => {
    const variants = design
      .getVariants()
      .flatMap(({ name, values, hasDash }) => [name, ...values.map((value) => `${name}${hasDash ? "-" : ""}${value}`)]);
    const classes = compiled(variants.flatMap((variant) => [`${variant}:p-1`, `md:${variant}:p-1`]));
    expect(classes.length).toBeGreaterThan(600);
    expect(await missedOf(classes)).toEqual([]);
  });
});
