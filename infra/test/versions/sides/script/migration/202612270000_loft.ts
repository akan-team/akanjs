import { migration } from "akanjs/server";

export default migration("The attic is called the loft")
  .plan(async ({ table }) => {
    const parcels = await table("parcel").count({ shelf: "attic" });
    return { summary: { parcels }, items: [] };
  })
  .apply(async ({ table }) => {
    await table("parcel").rewrite(({ _doc }) => _doc.shelf === "attic" && { shelf: "loft" });
  })
  .verify(async ({ table }) => {
    const left = await table("parcel").count({ shelf: "attic" });
    return left ? [`${left} parcels are still in the attic`] : [];
  });
