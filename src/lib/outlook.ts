import { CATEGORIES, type Category } from "./gemini";
import {
  isPromotionalMail as sharedIsPromotionalMail,
  MAX_MAILS_SAFETY_CAP,
  FETCH_CONCURRENCY,
  type AttachmentMeta,
  type MailSummary,
  type DateRangeOptions,
} from "./mail-shared";

export { sharedIsPromotionalMail as isPromotionalMail };
export type { AttachmentMeta, MailSummary, DateRangeOptions };

const GRAPH_BASE = "https://graph.microsoft.com/v1.0";

export type OutlookClient = { accessToken: string };

export function getOutlookClient(accessToken: string): OutlookClient {
  return { accessToken };
}

async function graphFetch(client: OutlookClient, path: string, init: RequestInit = {}) {
  const res = await fetch(`${GRAPH_BASE}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${client.accessToken}`,
      "Content-Type": "application/json",
      ...init.headers,
    },
  });
  if (!res.ok) {
    if (res.status === 429) {
      const retryAfter = res.headers.get("Retry-After");
      throw new Error(`Outlook API 요청이 너무 몰렸습니다${retryAfter ? ` (${retryAfter}초 후 재시도 권장)` : ""}.`);
    }
    const text = await res.text().catch(() => "");
    throw new Error(`Outlook API 오류 (${res.status}): ${text.slice(0, 300)}`);
  }
  // send 등 일부 엔드포인트는 202/204로 본문 없이 끝난다. Content-Length로 먼저 걸러서
  // 빈 본문에 res.json()을 호출해 파싱 에러가 나는 걸 막는다.
  if (res.status === 204 || res.headers.get("Content-Length") === "0") return null;
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

function headerValue(headers: { name?: string; value?: string }[] | undefined, name: string) {
  return headers?.find((h) => h.name?.toLowerCase() === name.toLowerCase())?.value ?? "";
}

// 답장/전달 체인에서 이전 메일이 인용구로 딸려오는 흔한 표기들. gmail.ts의 동일 로직과 맞춤.
const QUOTE_MARKERS = [
  /\n\s*on\s.{0,120}\swrote:\s*\n/i,
  /\n-{2,}\s*original message\s*-{2,}/i,
  /\n-{2,}\s*원본 메일\s*-{2,}/,
  /\n(보낸사람|발신)\s*:/,
];

function stripQuotedHistory(text: string): string {
  let cutAt = text.length;
  for (const marker of QUOTE_MARKERS) {
    const match = text.match(marker);
    if (match && match.index !== undefined && match.index < cutAt) {
      cutAt = match.index;
    }
  }
  return text.slice(0, cutAt).trim();
}

type GraphMessage = {
  id: string;
  conversationId?: string;
  from?: { emailAddress?: { name?: string; address?: string } };
  subject?: string;
  receivedDateTime?: string;
  sentDateTime?: string;
  bodyPreview?: string;
  body?: { content?: string; contentType?: string };
  isRead?: boolean;
  categories?: string[];
  internetMessageHeaders?: { name?: string; value?: string }[];
  internetMessageId?: string;
  attachments?: {
    id: string;
    name?: string;
    contentType?: string;
    size?: number;
    isInline?: boolean;
  }[];
};

function formatFrom(from: GraphMessage["from"]) {
  const name = from?.emailAddress?.name ?? "";
  const address = from?.emailAddress?.address ?? "";
  if (!address) return name;
  return name && name !== address ? `${name} <${address}>` : address;
}

async function hasRepliedAfterMessage(client: OutlookClient, conversationId: string | undefined, receivedDateTime: string | undefined) {
  if (!conversationId || !receivedDateTime) return false;
  try {
    const data = (await graphFetch(
      client,
      `/me/mailFolders/sentitems/messages?$filter=conversationId eq '${conversationId}'&$select=sentDateTime`
    )) as { value?: { sentDateTime?: string }[] };
    const received = new Date(receivedDateTime).getTime();
    return (data.value ?? []).some((m) => m.sentDateTime && new Date(m.sentDateTime).getTime() > received);
  } catch {
    return false;
  }
}

function buildMailSummary(msg: GraphMessage, hasReplied: boolean): MailSummary {
  const rawBody = msg.body?.content ?? msg.bodyPreview ?? "";
  const cleanBody = stripQuotedHistory(rawBody);
  const precedence = headerValue(msg.internetMessageHeaders, "Precedence").toLowerCase();
  const attachments: AttachmentMeta[] = (msg.attachments ?? [])
    .filter((a) => !a.isInline)
    .map((a) => ({
      attachmentId: a.id,
      filename: a.name ?? "attachment",
      mimeType: a.contentType ?? "application/octet-stream",
      size: a.size ?? 0,
    }));

  return {
    id: msg.id,
    threadId: msg.conversationId ?? "",
    from: formatFrom(msg.from),
    subject: msg.subject ?? "",
    date: msg.receivedDateTime ?? "",
    snippet: msg.bodyPreview ?? "",
    bodyText: cleanBody.slice(0, 4000),
    fullBodyText: cleanBody.slice(0, 20000),
    // Outlook에는 Gmail 라벨이 없으므로 categories[]를 labelIds 자리에 그대로 쓴다.
    // CATEGORY_PROMOTIONS 같은 Gmail 전용 값은 여기 절대 안 들어있으므로 isPromotionalMail의
    // 나머지 신호(제목/헤더)로만 판별된다.
    labelIds: msg.categories ?? [],
    hasListUnsubscribe: headerValue(msg.internetMessageHeaders, "List-Unsubscribe").length > 0,
    isBulkPrecedence: precedence === "bulk" || precedence === "list",
    attachments,
    hasReplied,
    isUnread: msg.isRead === false,
  };
}

const MESSAGE_SELECT =
  "id,conversationId,from,subject,receivedDateTime,bodyPreview,body,isRead,categories,internetMessageHeaders,internetMessageId";

export async function listRecentMails(
  client: OutlookClient,
  options: DateRangeOptions = {}
): Promise<{ mails: MailSummary[]; truncated: boolean }> {
  const cap = Math.min(options.maxResults ?? MAX_MAILS_SAFETY_CAP, MAX_MAILS_SAFETY_CAP);

  const filters: string[] = [];
  // DateRangeOptions.after/before는 YYYY-MM-DD ISO 날짜(제공자 공용 계약) — Graph 필터가
  // 요구하는 ISO 8601 datetime으로 변환한다.
  if (options.after) filters.push(`receivedDateTime ge ${options.after}T00:00:00Z`);
  if (options.before) filters.push(`receivedDateTime lt ${options.before}T00:00:00Z`);
  const filterQuery = filters.length > 0 ? `&$filter=${encodeURIComponent(filters.join(" and "))}` : "";

  const messages: GraphMessage[] = [];
  let path: string | null =
    `/me/mailFolders/inbox/messages?$select=${MESSAGE_SELECT}&$expand=attachments($select=id,name,contentType,size,isInline)&$top=50${filterQuery}`;

  while (path && messages.length < cap) {
    const data: { value?: GraphMessage[]; "@odata.nextLink"?: string } = path.startsWith("http")
      ? await graphFetchAbsolute(client, path)
      : await graphFetch(client, path);
    messages.push(...(data.value ?? []));
    path = data["@odata.nextLink"] ?? null;
  }

  const truncated = messages.length > cap || !!path;
  const limited = messages.slice(0, cap);

  const mails: MailSummary[] = [];
  for (let i = 0; i < limited.length; i += FETCH_CONCURRENCY) {
    const batch = limited.slice(i, i + FETCH_CONCURRENCY);
    const batchResults = await Promise.all(
      batch.map(async (msg) => {
        const hasReplied = await hasRepliedAfterMessage(client, msg.conversationId, msg.receivedDateTime);
        return buildMailSummary(msg, hasReplied);
      })
    );
    mails.push(...batchResults);
  }
  return { mails, truncated };
}

// @odata.nextLink는 전체 URL이라 GRAPH_BASE를 다시 붙이면 안 되므로 별도 처리.
async function graphFetchAbsolute(client: OutlookClient, url: string) {
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${client.accessToken}`, "Content-Type": "application/json" },
  });
  if (!res.ok) throw new Error(`Outlook API 오류 (${res.status}): ${await res.text()}`);
  return res.json();
}

export async function getMessageRfcId(client: OutlookClient, messageId: string) {
  const msg = (await graphFetch(
    client,
    `/me/messages/${messageId}?$select=internetMessageId,from,subject,conversationId`
  )) as GraphMessage;
  return {
    rfcMessageId: msg.internetMessageId ?? "",
    from: formatFrom(msg.from),
    subject: msg.subject ?? "",
    threadId: msg.conversationId ?? "",
  };
}

export async function createDraftReply(client: OutlookClient, params: { messageId: string; bodyText: string }) {
  const draft = (await graphFetch(client, `/me/messages/${params.messageId}/createReply`, {
    method: "POST",
    body: JSON.stringify({}),
  })) as GraphMessage;

  await graphFetch(client, `/me/messages/${draft.id}`, {
    method: "PATCH",
    body: JSON.stringify({ body: { contentType: "text", content: params.bodyText } }),
  });

  return { id: draft.id };
}

export async function updateAndSendDraft(
  client: OutlookClient,
  params: { draftId: string; messageId: string; bodyText: string }
) {
  await graphFetch(client, `/me/messages/${params.draftId}`, {
    method: "PATCH",
    body: JSON.stringify({ body: { contentType: "text", content: params.bodyText } }),
  });
  await graphFetch(client, `/me/messages/${params.draftId}/send`, { method: "POST" });
  return { id: params.draftId };
}

// Outlook 카테고리는 임의 문자열이 바로 동작하고 사전 등록/생성이 필요 없다(Gmail의 라벨
// 생성 절차와 다른 부분). 그래서 API 호출 없이 이름만 매핑해서 반환한다.
const CATEGORY_NAMES: Record<Category, string> = {
  업무성: "이노인박스/업무성",
  정보성: "이노인박스/정보성",
  개인용: "이노인박스/개인용",
  광고성: "이노인박스/광고성",
};

export async function getCategoryLabelMap(): Promise<Record<Category, string>> {
  return { ...CATEGORY_NAMES };
}

export function categoryFromLabelIds(labelIds: string[], labelMap: Record<Category, string>): Category | undefined {
  return CATEGORIES.find((category) => labelIds.includes(labelMap[category]));
}

export async function setMailCategoryLabel(
  client: OutlookClient,
  messageId: string,
  category: Category,
  labelMap: Record<Category, string>
) {
  // Outlook categories[]는 PATCH가 전체 배열을 덮어쓴다(Gmail의 addLabelIds/removeLabelIds처럼
  // 부분 수정이 아님). 그래서 먼저 현재 값을 읽어서, 우리 4종 중 기존에 붙어있던 것만 제거하고
  // 새 값을 더한 배열을 통째로 PATCH해야 사용자가 Outlook에서 직접 붙인 다른 카테고리를 안 지운다.
  const current = (await graphFetch(client, `/me/messages/${messageId}?$select=categories`)) as {
    categories?: string[];
  };
  const ourLabelValues = CATEGORIES.map((c) => labelMap[c]);
  const kept = (current.categories ?? []).filter((c) => !ourLabelValues.includes(c));
  const targetLabel = labelMap[category];
  const next = targetLabel ? [...kept, targetLabel] : kept;

  await graphFetch(client, `/me/messages/${messageId}`, {
    method: "PATCH",
    body: JSON.stringify({ categories: next }),
  });
}

export async function trashMail(client: OutlookClient, messageId: string) {
  await graphFetch(client, `/me/messages/${messageId}/move`, {
    method: "POST",
    body: JSON.stringify({ destinationId: "deleteditems" }),
  });
}

export async function markMailAsRead(client: OutlookClient, messageId: string) {
  await graphFetch(client, `/me/messages/${messageId}`, {
    method: "PATCH",
    body: JSON.stringify({ isRead: true }),
  });
}

export async function getAttachmentData(
  client: OutlookClient,
  messageId: string,
  attachmentId: string
): Promise<{ data: string; encoding: "base64" | "base64url" }> {
  const attachment = (await graphFetch(client, `/me/messages/${messageId}/attachments/${attachmentId}`)) as {
    contentBytes?: string;
  };
  return { data: attachment.contentBytes ?? "", encoding: "base64" };
}
