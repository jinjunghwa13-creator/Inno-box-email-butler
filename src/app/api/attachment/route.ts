import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { getGmailClient, getAttachmentData } from "@/lib/gmail";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const session = await auth();
  if (!session?.accessToken) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const url = new URL(request.url);
  const messageId = url.searchParams.get("messageId");
  const attachmentId = url.searchParams.get("attachmentId");
  const filename = url.searchParams.get("filename") ?? "attachment";
  const mimeType = url.searchParams.get("mimeType") ?? "application/octet-stream";

  if (!messageId || !attachmentId) {
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  }

  try {
    const gmail = getGmailClient(session.accessToken);
    const base64url = await getAttachmentData(gmail, messageId, attachmentId);
    const buffer = Buffer.from(base64url, "base64url");

    return new NextResponse(buffer, {
      headers: {
        "Content-Type": mimeType,
        "Content-Disposition": `attachment; filename="${encodeURIComponent(filename)}"`,
        "Content-Length": String(buffer.byteLength),
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "첨부파일을 불러오지 못했습니다.";
    console.error("[/api/attachment]", err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
