import { GoogleGenAI } from "@google/genai";

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

const MODEL = "gemini-3.1-flash-lite";

export const TONES = ["완전 사적", "중대 비즈니스", "가벼운 비즈니스"] as const;
export type Tone = (typeof TONES)[number];

export const CATEGORIES = ["업무성", "개인용", "정보성", "광고성"] as const;
export type Category = (typeof CATEGORIES)[number];

export type Classification = {
  category: Category;
  needsReply: boolean;
  tone: Tone;
  summary: string;
  suggestedActions: string[];
};

const CLASSIFY_SYSTEM_INSTRUCTION =
  "너는 사용자의 개인 이메일을 대신 검토하는 비서다. 입력으로 여러 개의 메일이 JSON 배열로 주어진다. " +
  "각 메일은 id, from, subject, body, attachments(첨부파일명 배열)를 갖는다. " +
  "각 메일마다 다음을 판단해서 입력과 같은 개수의 결과를 반환한다.\n" +
  "1. category: 반드시 '업무성', '개인용', '정보성', '광고성' 중 하나. 업무성=회사·프로젝트 관련 메일. " +
  "사람이 직접 정리한 회의록, 미팅 요약, 주간 보고, 액션아이템 공유처럼 업무상 확인이나 후속 조치가 " +
  "필요한 보고성 메일은 정보성이 아니라 업무성으로 분류한다. " +
  "단, Otter/Read.ai/Zoom/Fireflies 같은 녹화·전사 봇이 자동으로 보내는 '회의 녹화본/트랜스크립트가 " +
  "준비되었습니다' 같은 단순 알림 메일은 액션아이템이 없는 자동 발송 알림이므로 정보성으로 분류한다. " +
  "개인용=지인·개인 용무, " +
  "정보성=영수증·청구서·서비스 알림·뉴스레터, 위에서 말한 자동 회의 녹화/전사본 알림 등 " +
  "업무와 무관하게 읽기만 하면 되는 메일, 광고성=마케팅·프로모션 메일.\n" +
  "2. needs_reply: 사용자의 답변이 필요한지. 정보성과 광고성은 대부분 false.\n" +
  "3. tone: '완전 사적', '중대 비즈니스', '가벼운 비즈니스' 중 하나(답변이 필요 없어도 형식상 채운다).\n" +
  "4. summary: 이 메일이 무슨 주제로 무슨 내용을 담고 있는지 한국어로, 반드시 250자 이내로 요약.\n" +
  "5. suggested_actions: 사용자가 취하면 좋을 구체적 행동 제안 목록(문자열 배열, 0~3개). " +
  "광고성은 항상 빈 배열([]). 정보성 메일에 첨부파일이 있고 영수증/청구서/명세서로 보이면 " +
  "'첨부파일 OO 내용 확인 후 저장하기' 형태로 제안. 업무성은 처리해야 할 일·회신 기한·확인할 사항 등을 " +
  "구체적으로. 개인용은 답장, 일정 확인, 캘린더 등록처럼 가볍게.\n" +
  "결과의 id는 입력으로 받은 id를 그대로 돌려준다.";

type RawClassification = {
  id: string;
  category: Category;
  needs_reply: boolean;
  tone: Tone;
  summary: string;
  suggested_actions: string[];
};

export async function classifyMails(
  mails: { id: string; from: string; subject: string; body: string; attachments: string[] }[]
): Promise<Record<string, Classification>> {
  if (mails.length === 0) return {};

  const response = await ai.models.generateContent({
    model: MODEL,
    config: {
      systemInstruction: CLASSIFY_SYSTEM_INSTRUCTION,
      responseMimeType: "application/json",
      responseJsonSchema: {
        type: "object",
        properties: {
          results: {
            type: "array",
            items: {
              type: "object",
              properties: {
                id: { type: "string" },
                category: { type: "string", enum: [...CATEGORIES] },
                needs_reply: { type: "boolean" },
                tone: { type: "string", enum: [...TONES] },
                summary: { type: "string" },
                suggested_actions: { type: "array", items: { type: "string" } },
              },
              required: ["id", "category", "needs_reply", "tone", "summary", "suggested_actions"],
            },
          },
        },
        required: ["results"],
      },
    },
    contents: JSON.stringify(
      mails.map((m) => ({
        id: m.id,
        from: m.from,
        subject: m.subject,
        body: m.body,
        attachments: m.attachments,
      }))
    ),
  });

  const text = response.text ?? "{}";
  const parsed = JSON.parse(text) as { results: RawClassification[] };

  const byId: Record<string, Classification> = {};
  for (const r of parsed.results ?? []) {
    byId[r.id] = {
      category: r.category,
      needsReply: r.needs_reply,
      tone: r.tone,
      summary: r.summary.slice(0, 250),
      suggestedActions: r.suggested_actions ?? [],
    };
  }
  return byId;
}

const QUESTIONS_SYSTEM_INSTRUCTION =
  "너는 사용자의 이메일 답장 작성을 돕는 비서다. 아래 원본 이메일을 읽고, 사용자가 실제로 의미 있는 " +
  "답장을 쓰려면 어떤 내용을 결정해서 알려줘야 하는지 짧고 구체적인 질문을 2~4개 만든다. " +
  "예시: 일정 제안이 있으면 '어느 날짜/시간이 가능하신가요?', 자료를 요청받았으면 '어떤 자료를 회신하시겠어요?', " +
  "승인/거절이 필요하면 '승인하시겠어요, 거절하시겠어요? 이유는?'. " +
  "'답장을 어떻게 쓸까요?' 같은 뻔하고 일반적인 질문은 만들지 않는다. " +
  "단순히 확인만 하면 되고 사용자가 결정할 내용이 없는 메일이면 질문을 1개만 만들거나 빈 배열을 반환해도 된다.";

export async function generateReplyQuestions(input: {
  from: string;
  subject: string;
  body: string;
}): Promise<string[]> {
  const response = await ai.models.generateContent({
    model: MODEL,
    config: {
      systemInstruction: QUESTIONS_SYSTEM_INSTRUCTION,
      responseMimeType: "application/json",
      responseJsonSchema: {
        type: "object",
        properties: {
          questions: { type: "array", items: { type: "string" } },
        },
        required: ["questions"],
      },
    },
    contents: `발신: ${input.from}\n제목: ${input.subject}\n본문:\n${input.body}`,
  });

  const text = response.text ?? "{}";
  const parsed = JSON.parse(text) as { questions?: string[] };
  return parsed.questions ?? [];
}

export const LANGUAGES = [
  "한국어",
  "영어",
  "일본어",
  "중국어",
  "프랑스어",
  "스페인어",
  "독일어",
  "이탈리아어",
  "포르투갈어",
  "러시아어",
] as const;
export type Language = (typeof LANGUAGES)[number];

export async function draftReply(input: {
  from: string;
  subject: string;
  body: string;
  tone: Tone;
  language: Language;
  answers?: { question: string; answer: string }[];
}) {
  const qa = (input.answers ?? []).filter((a) => a.answer.trim().length > 0);
  const qaText = qa.length
    ? `\n\n사용자가 미리 답변한 내용(반드시 답장 본문에 자연스럽게 반영할 것):\n` +
      qa.map((a, i) => `${i + 1}. Q: ${a.question}\n   A: ${a.answer}`).join("\n")
    : "";

  const response = await ai.models.generateContent({
    model: MODEL,
    config: {
      systemInstruction:
        `너는 사용자를 대신해 이메일 답장 초안을 쓰는 비서다. 반드시 ${input.language}로 작성한다(다른 언어 섞지 않는다). ` +
        `지정된 어투로 자연스러운 답장을 작성한다. ` +
        `어투 설명 - 완전 사적: 친구/지인에게 쓰듯 편안하고 짧은 구어체. 단, 언어가 한국어인 경우 ` +
        `반드시 존댓말(-요/-습니다 체)을 사용하고 반말은 절대 쓰지 않는다. ` +
        `중대 비즈니스: 격식을 갖춘 정중한 비즈니스 문어체, 도입부에 짧은 인사와 맥락 환기 포함. ` +
        `가벼운 비즈니스: 정중하지만 간결하고 실무적인 톤, 과한 격식은 생략. ` +
        `사용자가 미리 답변한 내용이 주어지면 일반적이고 두루뭉술한 답장 대신 그 내용을 구체적으로 반영해서 쓴다. ` +
        `본문만 출력하고 제목이나 서명란은 쓰지 않는다.`,
    },
    contents:
      `원본 이메일\n발신: ${input.from}\n제목: ${input.subject}\n본문:\n${input.body}` +
      qaText +
      `\n\n요청 어투: ${input.tone}\n요청 언어: ${input.language}\n위 어투와 언어로 답장 초안을 작성해줘.`,
  });
  return response.text ?? "";
}
