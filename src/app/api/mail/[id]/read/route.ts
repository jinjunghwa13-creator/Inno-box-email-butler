import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { getGmailClient, markMailAsRead } from "@/lib/gmail";

export const dynamic = "force-dynamic";

export async function POST(_request: Request, context: RouteContext<"/api/mail/[id]/read">) {
  const session = await auth();
  if (!session?.accessToken) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const { id } = await context.params;

  try {
    const gmail = getGmailClient(session.accessToken);
    await markMailAsRead(gmail, id);
    return NextResponse.json({ ok: true });
  } catch (err) {
    const message = err instanceof Error ? err.message : "읽음 처리에 실패했습니다.";
    console.error("[/api/mail/:id/read POST]", err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
