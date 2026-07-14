import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { getGmailClient, createDraftReply } from "@/lib/gmail";
import { draftReply, TONES, LANGUAGES, type Tone, type Language } from "@/lib/gemini";

export const dynamic = "force-dynamic";

type DraftRequestBody = {
  messageId: string;
  from: string;
  subject: string;
  body: string;
  tone: Tone;
  language: Language;
  answers?: { question: string; answer: string }[];
};

export async function POST(request: Request) {
  const session = await auth();
  if (!session?.accessToken) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const payload = (await request.json()) as Partial<DraftRequestBody>;
  if (!payload.messageId || !payload.from || !payload.subject || !payload.tone || !payload.language) {
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  }
  if (!TONES.includes(payload.tone)) {
    return NextResponse.json({ error: "invalid_tone" }, { status: 400 });
  }
  if (!LANGUAGES.includes(payload.language)) {
    return NextResponse.json({ error: "invalid_language" }, { status: 400 });
  }

  try {
    const draftText = await draftReply({
      from: payload.from,
      subject: payload.subject,
      body: payload.body ?? "",
      tone: payload.tone,
      language: payload.language,
      answers: payload.answers,
    });

    const gmail = getGmailClient(session.accessToken);
    const draft = await createDraftReply(gmail, {
      messageId: payload.messageId,
      bodyText: draftText,
    });

    return NextResponse.json({ draftId: draft.id, draftText });
  } catch (err) {
    const message = err instanceof Error ? err.message : "초안을 생성하지 못했습니다.";
    console.error("[/api/draft]", err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
