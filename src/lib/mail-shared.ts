export type AttachmentMeta = {
  attachmentId: string;
  filename: string;
  mimeType: string;
  size: number;
};

export type MailSummary = {
  id: string;
  threadId: string;
  from: string;
  subject: string;
  date: string;
  snippet: string;
  bodyText: string;
  fullBodyText: string;
  labelIds: string[];
  hasListUnsubscribe: boolean;
  isBulkPrecedence: boolean;
  attachments: AttachmentMeta[];
  hasReplied: boolean;
  isUnread: boolean;
};

// after/before는 제공자 공용 계약으로 YYYY-MM-DD ISO 날짜를 쓴다(전달하는 쪽에서 이미 포함/제외
// 의미를 확정해서 넘긴다). Gmail 검색 문법(YYYY/MM/DD)이나 Graph의 ISO datetime 필터 등
// 제공자별 실제 쿼리 형식으로의 변환은 각 lib(gmail.ts/outlook.ts) 내부에서만 처리한다.
export type DateRangeOptions = {
  after?: string;
  before?: string;
  maxResults?: number;
};

// 광고성 메일 판별 신호. 국가별로 제목 표기 의무가 다르다(한국 정보통신망법 제50조는 "(광고)"를
// 제목 앞에 명시하도록 법으로 강제하지만, 미국 CAN-SPAM/일본 특정전자메일법/EU ePrivacy는 제목 형식을
// 특정하지 않는다). 그래서 한국 법적 표기 + Gmail 자체 분류 라벨 + 국제적으로 공통된 대량발송 기술
// 신호(List-Unsubscribe, Precedence: bulk/list)를 함께 본다. labelIds에 Gmail의
// CATEGORY_PROMOTIONS가 없어도(Outlook 메일 등) 나머지 신호로 판별 가능하다.
const KOREAN_AD_PREFIX = /^\s*[([]\s*광고\s*[)\]]/;

export function isPromotionalMail(mail: {
  subject: string;
  labelIds: string[];
  hasListUnsubscribe: boolean;
  isBulkPrecedence: boolean;
}) {
  if (mail.labelIds.includes("CATEGORY_PROMOTIONS")) return true;
  if (KOREAN_AD_PREFIX.test(mail.subject)) return true;
  if (mail.hasListUnsubscribe && mail.isBulkPrecedence) return true;
  return false;
}

// 진짜 무제한은 아니고, 극단적으로 넓은 기간을 잘못 선택했을 때를 대비한 안전장치.
// 일반적인 개인 메일함에서 정상적인 조회 기간이라면 이 한도에 걸릴 일은 거의 없다.
export const MAX_MAILS_SAFETY_CAP = 500;
export const FETCH_CONCURRENCY = 10;
