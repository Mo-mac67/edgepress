import { NextResponse } from "next/server";

/** Browser tests only (EDGEPRESS_E2E_FAULTS=1): an API error, to check the error log. Not found otherwise. */
export async function GET() {
  if (process.env.EDGEPRESS_E2E_FAULTS !== "1") return NextResponse.json({ error: "Not found" }, { status: 404 });
  throw new Error("e2e: deliberate API failure");
}
