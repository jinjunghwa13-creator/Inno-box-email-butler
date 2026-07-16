import type { Session } from "next-auth";
import type { Category } from "./gemini";
import type { MailSummary, DateRangeOptions } from "./mail-shared";
import * as gmailLib from "./gmail";
import * as outlookLib from "./outlook";

export type AttachmentPayload = { data: string; encoding: "base64" | "base64url" };

export type MailProvider = {
  listRecentMails(options?: DateRangeOptions): Promise<{ mails: MailSummary[]; truncated: boolean }>;
  getCategoryLabelMap(): Promise<Record<Category, string>>;
  categoryFromLabelIds(labelIds: string[], labelMap: Record<Category, string>): Category | undefined;
  setMailCategoryLabel(messageId: string, category: Category, labelMap: Record<Category, string>): Promise<void>;
  createDraftReply(params: { messageId: string; bodyText: string }): Promise<{ id: string }>;
  updateAndSendDraft(params: { draftId: string; messageId: string; bodyText: string }): Promise<{ id: string }>;
  trashMail(messageId: string): Promise<void>;
  markMailAsRead(messageId: string): Promise<void>;
  getAttachmentData(messageId: string, attachmentId: string): Promise<AttachmentPayload>;
};

// 세션의 provider(로그인한 제공자)에 맞는 함수 세트를 반환한다. API 라우트는 이 팩토리 하나만
// 알면 되고, Gmail/Outlook 각각의 구현 세부사항(라벨 vs 카테고리, base64url vs base64 등)은
// 이 파일 안에서만 분기된다. 새 제공자가 추가되면 여기 분기 하나만 늘리면 된다.
export function getMailProvider(session: Session): MailProvider {
  const accessToken = session.accessToken;
  if (!accessToken) throw new Error("세션에 accessToken이 없습니다.");

  if (session.provider === "microsoft-entra-id") {
    const client = outlookLib.getOutlookClient(accessToken);
    return {
      listRecentMails: (options) => outlookLib.listRecentMails(client, options),
      getCategoryLabelMap: () => outlookLib.getCategoryLabelMap(),
      categoryFromLabelIds: (labelIds, labelMap) => outlookLib.categoryFromLabelIds(labelIds, labelMap),
      setMailCategoryLabel: (messageId, category, labelMap) =>
        outlookLib.setMailCategoryLabel(client, messageId, category, labelMap),
      createDraftReply: (params) => outlookLib.createDraftReply(client, params),
      updateAndSendDraft: (params) => outlookLib.updateAndSendDraft(client, params),
      trashMail: (messageId) => outlookLib.trashMail(client, messageId),
      markMailAsRead: (messageId) => outlookLib.markMailAsRead(client, messageId),
      getAttachmentData: (messageId, attachmentId) => outlookLib.getAttachmentData(client, messageId, attachmentId),
    };
  }

  const gmail = gmailLib.getGmailClient(accessToken);
  return {
    listRecentMails: (options) => gmailLib.listRecentMails(gmail, options),
    getCategoryLabelMap: () => gmailLib.getCategoryLabelMap(gmail),
    categoryFromLabelIds: (labelIds, labelMap) => gmailLib.categoryFromLabelIds(labelIds, labelMap),
    setMailCategoryLabel: (messageId, category, labelMap) =>
      gmailLib.setMailCategoryLabel(gmail, messageId, category, labelMap),
    createDraftReply: (params) => gmailLib.createDraftReply(gmail, params),
    updateAndSendDraft: (params) => gmailLib.updateAndSendDraft(gmail, params),
    trashMail: (messageId) => gmailLib.trashMail(gmail, messageId),
    markMailAsRead: (messageId) => gmailLib.markMailAsRead(gmail, messageId),
    getAttachmentData: (messageId, attachmentId) => gmailLib.getAttachmentData(gmail, messageId, attachmentId),
  };
}

// isPromotionalMail은 provider와 무관한 순수 함수라서 mail-shared.ts에서 바로 재노출한다.
export { isPromotionalMail } from "./mail-shared";
