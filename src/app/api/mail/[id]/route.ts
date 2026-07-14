import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { getGmailClient, trashMail } from "@/lib/gmail";

export const dynamic = "force-dynamic";

export async function DELETE(_request: Request, context: RouteContext<"/api/mail/[id]">) {
  const session = await auth();
  if (!session?.accessToken) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const { id } = await context.params;

  try {
    const gmail = getGmailClient(session.accessToken);
    await trashMail(gmail, id);
    return NextResponse.json({ ok: true });
  } catch (err) {
    const message = err instanceof Error ? err.message : "메일을 삭제하지 못했습니다.";
    console.error("[/api/mail/:id DELETE]", err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
