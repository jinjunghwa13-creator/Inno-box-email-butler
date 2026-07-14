import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { generateReplyQuestions } from "@/lib/gemini";

export const dynamic = "force-dynamic";

type QuestionsRequestBody = {
  from: string;
  subject: string;
  body: string;
};

export async function POST(request: Request) {
  const session = await auth();
  if (!session?.accessToken) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const payload = (await request.json()) as Partial<QuestionsRequestBody>;
  if (!payload.from || !payload.subject || payload.body === undefined) {
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  }

  try {
    const questions = await generateReplyQuestions({
      from: payload.from,
      subject: payload.subject,
      body: payload.body,
    });
    return NextResponse.json({ questions });
  } catch (err) {
    const message = err instanceof Error ? err.message : "질문 생성에 실패했습니다.";
    console.error("[/api/questions]", err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
