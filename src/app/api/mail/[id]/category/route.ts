import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { getGmailClient, getCategoryLabelMap, setMailCategoryLabel } from "@/lib/gmail";
import { CATEGORIES, type Category } from "@/lib/gemini";

export const dynamic = "force-dynamic";

type CategoryRequestBody = { category: Category };

export async function PATCH(request: Request, context: RouteContext<"/api/mail/[id]/category">) {
  const session = await auth();
  if (!session?.accessToken) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const { id } = await context.params;
  const payload = (await request.json()) as Partial<CategoryRequestBody>;
  if (!payload.category || !CATEGORIES.includes(payload.category)) {
    return NextResponse.json({ error: "invalid_category" }, { status: 400 });
  }

  try {
    const gmail = getGmailClient(session.accessToken);
    const labelMap = await getCategoryLabelMap(gmail);
    await setMailCategoryLabel(gmail, id, payload.category, labelMap);
    return NextResponse.json({ ok: true });
  } catch (err) {
    const message = err instanceof Error ? err.message : "분류 저장에 실패했습니다.";
    console.error("[/api/mail/:id/category PATCH]", err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
