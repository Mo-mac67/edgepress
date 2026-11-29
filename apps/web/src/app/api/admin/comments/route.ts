import { NextResponse } from "next/server";
import { hasAdminTab } from "@/lib/admin-auth";
import { getAllComments } from "@/lib/comments-store";

export async function GET() {
  if (!(await hasAdminTab("blog"))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  return NextResponse.json({ comments: await getAllComments() });
}
