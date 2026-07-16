import { google, gmail_v1 } from "googleapis";
import { CATEGORIES, type Category } from "./gemini";
import {
  isPromotionalMail,
  MAX_MAILS_SAFETY_CAP,
  FETCH_CONCURRENCY,
  type AttachmentMeta,
  type MailSummary,
  type DateRangeOptions,
} from "./mail-shared";

export { isPromotionalMail };
export type { AttachmentMeta, MailSummary, DateRangeOptions };

export function getGmailClient(accessToken: string) {
  const auth = new google.auth.OAuth2();
  auth.setCredentials({ access_token: accessToken });
  return google.gmail({ version: "v1", auth });
}

function headerValue(headers: gmail_v1.Schema$MessagePartHeader[] | undefined, name: string) {
  return headers?.find((h) => h.name?.toLowerCase() === name.toLowerCase())?.value ?? "";
}

function extractBodyText(part: gmail_v1.Schema$MessagePart | undefined): string {
  if (!part) return "";
  if (part.mimeType === "text/plain" && part.body?.data) {
    return Buffer.from(part.body.data, "base64url").toString("utf-8");
  }
  if (part.parts) {
    for (const child of part.parts) {
      const text = extractBodyText(child);
      if (text) return text;
    }
  }
  if (part.mimeType === "text/html" && part.body?.data) {
    const html = Buffer.from(part.body.data, "base64url").toString("utf-8");
    return html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  }
  return "";
}

function extractAttachments(part: gmail_v1.Schema$MessagePart | undefined): AttachmentMeta[] {
  if (!part) return [];
  const found: AttachmentMeta[] = [];
  if (part.filename && part.body?.attachmentId) {
    const disposition = headerValue(part.headers, "Content-Disposition").toLowerCase();
    const hasContentId = headerValue(part.headers, "Content-ID").length > 0;
    const isInlineEmbed = disposition.startsWith("inline") || hasContentId;
    if (!isInlineEmbed) {
      found.push({
        attachmentId: part.body.attachmentId,
        filename: part.filename,
        mimeType: part.mimeType ?? "application/octet-stream",
        size: part.body.size ?? 0,
      });
    }
  }
  if (part.parts) {
    for (const child of part.parts) {
      found.push(...extractAttachments(child));
    }
  }
  return found;
}

// 답장/전달 체인에서 이전 메일이 인용구로 딸려오는 흔한 표기들. 이 지점부터는
// "이 메일 자체의 본문"이 아니라 과거 대화 기록이므로 전체보기에서 잘라낸다.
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

// "답변완료"는 스레드 전체가 아니라 이 메일 한 통 기준으로 판단한다: 이 메일보다 뒤에(Gmail
// threads.get의 messages 배열은 시간순) 내가 보낸(SENT) 메시지가 있으면 이 메일에는 답을 한 것이다.
// 그 뒤에 상대가 다시 답장해서 스레드의 최신 메시지가 상대방 것이 되어도, 이 특정 메일 자체는
// 이미 답변완료 상태를 유지해야 한다 (새로 온 메시지는 그 메시지 자신의 답변완료 여부로 따로 판단됨).
async function hasRepliedAfterMessage(
  gmail: gmail_v1.Gmail,
  threadId: string,
  messageId: string
): Promise<boolean> {
  if (!threadId) return false;
  const thread = await gmail.users.threads.get({ userId: "me", id: threadId, format: "minimal" });
  const messages = thread.data.messages ?? [];
  const index = messages.findIndex((m) => m.id === messageId);
  if (index === -1) return false;
  return messages.slice(index + 1).some((m) => (m.labelIds ?? []).includes("SENT"));
}

async function buildMailSummary(gmail: gmail_v1.Gmail, id: string, threadId: string): Promise<MailSummary> {
  const [full, hasReplied] = await Promise.all([
    gmail.users.messages.get({ userId: "me", id, format: "full" }),
    hasRepliedAfterMessage(gmail, threadId, id),
  ]);
  const headers = full.data.payload?.headers ?? [];
  const precedence = headerValue(headers, "Precedence").toLowerCase();
  const cleanBody = stripQuotedHistory(extractBodyText(full.data.payload));
  return {
    id,
    threadId: full.data.threadId ?? threadId,
    from: headerValue(headers, "From"),
    subject: headerValue(headers, "Subject"),
    date: headerValue(headers, "Date"),
    snippet: full.data.snippet ?? "",
    bodyText: cleanBody.slice(0, 4000),
    fullBodyText: cleanBody.slice(0, 20000),
    labelIds: full.data.labelIds ?? [],
    hasListUnsubscribe: headerValue(headers, "List-Unsubscribe").length > 0,
    isBulkPrecedence: precedence === "bulk" || precedence === "list",
    attachments: extractAttachments(full.data.payload),
    hasReplied,
    isUnread: (full.data.labelIds ?? []).includes("UNREAD"),
  };
}

// DateRangeOptions.after/before는 제공자 공용으로 YYYY-MM-DD ISO 날짜를 쓴다. Gmail 검색
// 문법은 YYYY/MM/DD를 요구하므로 여기서만 변환한다.
function toGmailQueryDate(isoDate: string) {
  return isoDate.replaceAll("-", "/");
}

export async function listRecentMails(
  gmail: gmail_v1.Gmail,
  options: DateRangeOptions = {}
): Promise<{ mails: MailSummary[]; truncated: boolean }> {
  const cap = Math.min(options.maxResults ?? MAX_MAILS_SAFETY_CAP, MAX_MAILS_SAFETY_CAP);
  const after = options.after ? toGmailQueryDate(options.after) : "";
  const before = options.before ? toGmailQueryDate(options.before) : "";
  const q =
    after || before
      ? ["in:inbox", after ? `after:${after}` : "", before ? `before:${before}` : ""].filter(Boolean).join(" ")
      : "in:inbox newer_than:7d";

  const ids: { id: string; threadId: string }[] = [];
  let pageToken: string | undefined;
  do {
    const list = await gmail.users.messages.list({
      userId: "me",
      q,
      maxResults: 500,
      pageToken,
    });
    for (const m of list.data.messages ?? []) {
      if (m.id) ids.push({ id: m.id, threadId: m.threadId ?? "" });
    }
    pageToken = list.data.nextPageToken ?? undefined;
  } while (pageToken && ids.length < cap);

  const truncated = ids.length > cap || !!pageToken;
  const limitedIds = ids.slice(0, cap);

  const mails: MailSummary[] = [];
  for (let i = 0; i < limitedIds.length; i += FETCH_CONCURRENCY) {
    const batch = limitedIds.slice(i, i + FETCH_CONCURRENCY);
    const batchResults = await Promise.all(batch.map((item) => buildMailSummary(gmail, item.id, item.threadId)));
    mails.push(...batchResults);
  }
  return { mails, truncated };
}

export async function getMessageRfcId(gmail: gmail_v1.Gmail, messageId: string) {
  const full = await gmail.users.messages.get({
    userId: "me",
    id: messageId,
    format: "metadata",
    metadataHeaders: ["Message-ID", "From", "Subject"],
  });
  const headers = full.data.payload?.headers ?? [];
  return {
    rfcMessageId: headerValue(headers, "Message-ID"),
    from: headerValue(headers, "From"),
    subject: headerValue(headers, "Subject"),
    threadId: full.data.threadId ?? "",
  };
}

function extractEmailAddress(fromHeader: string) {
  const match = fromHeader.match(/<([^>]+)>/);
  return match ? match[1] : fromHeader.trim();
}

function encodeMimeWord(text: string) {
  if (/^[\x00-\x7F]*$/.test(text)) return text;
  return `=?UTF-8?B?${Buffer.from(text, "utf-8").toString("base64")}?=`;
}

async function buildReplyRaw(
  gmail: gmail_v1.Gmail,
  params: { messageId: string; bodyText: string }
) {
  const { rfcMessageId, from, subject, threadId } = await getMessageRfcId(gmail, params.messageId);
  const to = extractEmailAddress(from);
  const replySubject = /^re:/i.test(subject) ? subject : `Re: ${subject}`;

  const lines = [
    `To: ${to}`,
    `Subject: ${encodeMimeWord(replySubject)}`,
    rfcMessageId ? `In-Reply-To: ${rfcMessageId}` : "",
    rfcMessageId ? `References: ${rfcMessageId}` : "",
    `Content-Type: text/plain; charset="UTF-8"`,
    "",
    params.bodyText,
  ].filter((line) => line !== "");

  return {
    raw: Buffer.from(lines.join("\r\n"), "utf-8").toString("base64url"),
    threadId,
  };
}

export async function createDraftReply(
  gmail: gmail_v1.Gmail,
  params: { messageId: string; bodyText: string }
): Promise<{ id: string }> {
  const { raw, threadId } = await buildReplyRaw(gmail, params);

  const draft = await gmail.users.drafts.create({
    userId: "me",
    requestBody: {
      message: { raw, threadId },
    },
  });
  if (!draft.data.id) throw new Error("초안 생성 응답에 id가 없습니다.");
  return { id: draft.data.id };
}

export async function updateAndSendDraft(
  gmail: gmail_v1.Gmail,
  params: { draftId: string; messageId: string; bodyText: string }
): Promise<{ id: string }> {
  const { raw, threadId } = await buildReplyRaw(gmail, {
    messageId: params.messageId,
    bodyText: params.bodyText,
  });

  await gmail.users.drafts.update({
    userId: "me",
    id: params.draftId,
    requestBody: { message: { raw, threadId } },
  });

  const sent = await gmail.users.drafts.send({
    userId: "me",
    requestBody: { id: params.draftId },
  });
  return { id: sent.data.id ?? params.draftId };
}

// 사용자가 분류를 확정/수정하면 로컬 브라우저가 아니라 Gmail 라벨에 저장한다.
// 라벨은 계정에 종속되므로 다른 기기·브라우저에서 로그인해도 동일하게 보인다.
const CATEGORY_LABEL_NAMES: Record<Category, string> = {
  업무성: "이노인박스/업무성",
  정보성: "이노인박스/정보성",
  개인용: "이노인박스/개인용",
  광고성: "이노인박스/광고성",
};

export async function getCategoryLabelMap(gmail: gmail_v1.Gmail): Promise<Record<Category, string>> {
  const list = await gmail.users.labels.list({ userId: "me" });
  const existing = new Map((list.data.labels ?? []).map((l) => [l.name ?? "", l.id ?? ""]));

  const result = {} as Record<Category, string>;
  for (const category of CATEGORIES) {
    const name = CATEGORY_LABEL_NAMES[category];
    let id = existing.get(name);
    if (!id) {
      const created = await gmail.users.labels.create({
        userId: "me",
        requestBody: { name, labelListVisibility: "labelShow", messageListVisibility: "show" },
      });
      id = created.data.id ?? undefined;
    }
    if (id) result[category] = id;
  }
  return result;
}

export function categoryFromLabelIds(
  labelIds: string[],
  labelMap: Record<Category, string>
): Category | undefined {
  return CATEGORIES.find((category) => labelIds.includes(labelMap[category]));
}

export async function setMailCategoryLabel(
  gmail: gmail_v1.Gmail,
  messageId: string,
  category: Category,
  labelMap: Record<Category, string>
) {
  const targetId = labelMap[category];
  const otherIds = CATEGORIES.filter((c) => c !== category)
    .map((c) => labelMap[c])
    .filter((id): id is string => !!id);

  await gmail.users.messages.modify({
    userId: "me",
    id: messageId,
    requestBody: {
      addLabelIds: targetId ? [targetId] : [],
      removeLabelIds: otherIds,
    },
  });
}

export async function trashMail(gmail: gmail_v1.Gmail, messageId: string) {
  await gmail.users.messages.trash({ userId: "me", id: messageId });
}

export async function markMailAsRead(gmail: gmail_v1.Gmail, messageId: string) {
  await gmail.users.messages.modify({
    userId: "me",
    id: messageId,
    requestBody: { removeLabelIds: ["UNREAD"] },
  });
}

export async function getAttachmentData(
  gmail: gmail_v1.Gmail,
  messageId: string,
  attachmentId: string
): Promise<{ data: string; encoding: "base64" | "base64url" }> {
  const res = await gmail.users.messages.attachments.get({
    userId: "me",
    messageId,
    id: attachmentId,
  });
  return { data: res.data.data ?? "", encoding: "base64url" };
}
