import type { NextRequest } from "next/server";
import { calendar } from "@/server/calendar";
import { json, read } from "@/server/http";

export async function GET(_req: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return read((db) => json(calendar(db, slug)));
}
