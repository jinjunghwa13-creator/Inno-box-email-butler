import { NextResponse } from "next/server";
import { auth } from "@/auth";
import {
  getGmailClient,
  listRecentMails,
  isPromotionalMail,
  getCategoryLabelMap,
  categoryFromLabelIds,
  setMailCategoryLabel,
} from "@/lib/gmail";
import { classifyMails, type Classification } from "@/lib/gemini";

export const dynamic = "force-dynamic";

function toGmailDate(isoDate: string) {
  return isoDate.replaceAll("-", "/");
}

// 종료일(YYYY-MM-DD)의 다음날을 순수 UTC 계산으로 구한다. 로컬 타임존을 거치는 계산은
// 서버가 UTC보다 앞선 시간대(KST 등)일 때 toISOString() 변환 과정에서 하루가 밀려 종료일
// 당일 메일이 통째로 빠지는 버그를 일으키므로, Date.UTC/getUTC*만 사용해 타임존 영향을 없앤다.
function nextDayIso(isoDate: string) {
  const [y, m, d] = isoDate.split("-").map(Number);
  const utc = new Date(Date.UTC(y, m - 1, d + 1));
  const yyyy = utc.getUTCFullYear();
  const mm = String(utc.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(utc.getUTCDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

export async function GET(request: Request) {
  const session = await auth();
  if (!session?.accessToken) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const afterParam = searchParams.get("after"); // YYYY-MM-DD, 포함
  const beforeParam = searchParams.get("before"); // YYYY-MM-DD, 포함(종료일 전체 포함하도록 다음날로 변환)

  const after = afterParam ? toGmailDate(afterParam) : undefined;
  const before = beforeParam ? toGmailDate(nextDayIso(beforeParam)) : undefined;

  try {
    const gmail = getGmailClient(session.accessToken);
    const [{ mails, truncated }, labelMap] = await Promise.all([
      listRecentMails(gmail, { after, before }),
      getCategoryLabelMap(gmail),
    ]);

    const preClassified = new Map<string, Classification>();
    const needsAiClassification = [];
    for (const mail of mails) {
      if (isPromotionalMail(mail)) {
        preClassified.set(mail.id, {
          category: "광고성",
          needsReply: false,
          tone: "가벼운 비즈니스",
          summary: (mail.snippet || mail.subject).slice(0, 250),
          suggestedActions: [],
        });
      } else {
        needsAiClassification.push(mail);
      }
    }

    const aiResults = await classifyMails(
      needsAiClassification.map((mail) => ({
        id: mail.id,
        from: mail.from,
        subject: mail.subject,
        body: mail.bodyText || mail.snippet,
        attachments: mail.attachments.map((a) => a.filename),
      }))
    );

    const results = await Promise.all(
      mails.map(async (mail) => {
        const classification = preClassified.get(mail.id) ?? aiResults[mail.id];
        // 사용자가 이전에 직접 확정/수정한 분류(Gmail 라벨)가 있으면 AI 추측보다 우선한다.
        const confirmedCategory = categoryFromLabelIds(mail.labelIds, labelMap);
        const base = classification ?? {
          category: "정보성" as const,
          needsReply: false,
          tone: "가벼운 비즈니스" as const,
          summary: "자동 분류 실패",
          suggestedActions: [],
        };
        const finalCategory = confirmedCategory ?? base.category;

        // 처음 분류되는 메일은 이번 결과를 Gmail 라벨로 즉시 고정한다.
        // 그래야 다음에 조회할 때 AI가 다시 판단하지 않고 이 값을 그대로 쓴다(조회할 때마다 분류가 바뀌는 문제 방지).
        if (!confirmedCategory && classification) {
          try {
            await setMailCategoryLabel(gmail, mail.id, finalCategory, labelMap);
          } catch (err) {
            console.error("[/api/mails] 분류 고정 실패", mail.id, err);
          }
        }

        return {
          ...mail,
          ...base,
          category: finalCategory,
          classificationFailed: !classification && !confirmedCategory,
        };
      })
    );

    return NextResponse.json({ mails: results, truncated });
  } catch (err) {
    const message = err instanceof Error ? err.message : "메일을 불러오지 못했습니다.";
    console.error("[/api/mails]", err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
