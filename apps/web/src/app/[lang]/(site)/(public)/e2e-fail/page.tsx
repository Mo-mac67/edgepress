import { notFound } from "next/navigation";

export const dynamic = "force-dynamic";

/** Browser tests only (EDGEPRESS_E2E_FAULTS=1): a page error, to check the reference visitors see. Not found otherwise. */
export default async function E2EFail() {
  if (process.env.EDGEPRESS_E2E_FAULTS !== "1") notFound();
  throw new Error("e2e: deliberate page failure");
}
