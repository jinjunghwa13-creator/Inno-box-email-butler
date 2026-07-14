import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { getGmailClient, updateAndSendDraft } from "@/lib/gmail";

export const dynamic = "force-dynamic";

type SendRequestBody = {
  draftId: string;
  messageId: string;
  bodyText: string;
};

export async function POST(request: Request) {
  const session = await auth();
  if (!session?.accessToken) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const payload = (await request.json()) as Partial<SendRequestBody>;
  if (!payload.draftId || !payload.messageId || !payload.bodyText) {
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  }

  try {
    const gmail = getGmailClient(session.accessToken);
    const result = await updateAndSendDraft(gmail, {
      draftId: payload.draftId,
      messageId: payload.messageId,
      bodyText: payload.bodyText,
    });
    return NextResponse.json({ ok: true, messageId: result.id });
  } catch (err) {
    const message = err instanceof Error ? err.message : "메일 발송에 실패했습니다.";
    console.error("[/api/send]", err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
