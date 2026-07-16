"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useSession, signIn, signOut } from "next-auth/react";
import Image from "next/image";

const TONES = ["완전 사적", "중대 비즈니스", "가벼운 비즈니스"] as const;
type Tone = (typeof TONES)[number];

const LANGUAGES = [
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
type Language = (typeof LANGUAGES)[number];

const CATEGORIES = ["업무성", "개인용", "정보성", "광고성"] as const;
type Category = (typeof CATEGORIES)[number];

const TABS = ["전체", "업무성", "정보성", "개인용", "광고성"] as const;
type Tab = (typeof TABS)[number];

const CATEGORY_STYLE: Record<Category, string> = {
  업무성: "bg-ino-yellow-light text-[#8a6d00] border-ino-yellow/60",
  정보성: "bg-ino-orange-light text-[#b23900] border-ino-orange/50",
  개인용: "bg-ino-blue-light text-ino-blue border-ino-blue/30",
  광고성: "bg-ino-medium-gray/20 text-ino-dark-gray border-ino-medium-gray/60",
};

type Attachment = { attachmentId: string; filename: string; mimeType: string; size: number };

type Mail = {
  id: string;
  threadId: string;
  from: string;
  subject: string;
  date: string;
  snippet: string;
  bodyText: string;
  fullBodyText: string;
  attachments: Attachment[];
  category: Category;
  needsReply: boolean;
  tone: Tone;
  summary: string;
  suggestedActions: string[];
  classificationFailed?: boolean;
  hasReplied: boolean;
  isUnread: boolean;
};

type DraftState = { status: "idle" | "loading" | "done" | "error"; text?: string; draftId?: string };
type SendState = { status: "idle" | "sending" | "sent" | "error"; error?: string };
type QuestionsState = { status: "idle" | "loading" | "done" | "error"; items?: string[]; error?: string };

function CategorySelect({
  value,
  onChange,
}: {
  value: Category;
  onChange: (category: Category) => void;
}) {
  return (
    <select
      value={value}
      onClick={(e) => e.stopPropagation()}
      onChange={(e) => onChange(e.target.value as Category)}
      className={`text-xs px-2 py-0.5 rounded border shrink-0 cursor-pointer ${CATEGORY_STYLE[value]}`}
    >
      {CATEGORIES.map((c) => (
        <option key={c} value={c} className="text-black bg-white">
          {c}
        </option>
      ))}
    </select>
  );
}

function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes}B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)}KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)}MB`;
}

function parseFrom(from: string): { name: string; email: string } {
  const match = from.match(/^(.*?)<([^>]+)>\s*$/);
  if (match) {
    const name = match[1].trim().replace(/^"|"$/g, "");
    return { name: name || match[2], email: match[2] };
  }
  return { name: from, email: from };
}

function isoDateDaysAgo(days: number) {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return d.toISOString().slice(0, 10);
}

function formatMailDate(raw: string): string {
  const d = new Date(raw);
  if (isNaN(d.getTime())) return raw;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}.${pad(d.getMonth() + 1)}.${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export default function Home() {
  const { data: session, status } = useSession();
  const [mails, setMails] = useState<Mail[]>([]);
  const [loadingMails, setLoadingMails] = useState(false);
  const [mailsError, setMailsError] = useState<string | null>(null);
  const [mailsTruncated, setMailsTruncated] = useState(false);
  const [tones, setTones] = useState<Record<string, Tone>>({});
  const [languages, setLanguages] = useState<Record<string, Language>>({});
  const [drafts, setDrafts] = useState<Record<string, DraftState>>({});
  const [draftEdits, setDraftEdits] = useState<Record<string, string>>({});
  const [sendStates, setSendStates] = useState<Record<string, SendState>>({});
  const [deleting, setDeleting] = useState<Record<string, boolean>>({});
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [activeTab, setActiveTab] = useState<Tab>("전체");
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [showFullBody, setShowFullBody] = useState<Record<string, boolean>>({});
  const [questions, setQuestions] = useState<Record<string, QuestionsState>>({});
  const [answers, setAnswers] = useState<Record<string, string[]>>({});
  const [categoryOverrides, setCategoryOverrides] = useState<Record<string, Category>>({});
  const [showMisclassifiedModal, setShowMisclassifiedModal] = useState(false);
  const [composeMailId, setComposeMailId] = useState<string | null>(null);
  const [afterDate, setAfterDate] = useState(() => isoDateDaysAgo(7));
  const [beforeDate, setBeforeDate] = useState(() => isoDateDaysAgo(0));
  const [senderFilter, setSenderFilter] = useState("");
  const [unreadOnly, setUnreadOnly] = useState(false);

  // 메일을 펼쳐서 내용을 보면(처음 한 번만) Gmail의 읽음 상태로 반영한다.
  function openMail(mail: Mail) {
    const isOpen = !!expanded[mail.id];
    setExpanded((prev) => ({ ...prev, [mail.id]: !prev[mail.id] }));
    if (!isOpen && mail.isUnread) {
      setMails((prev) => prev.map((m) => (m.id === mail.id ? { ...m, isUnread: false } : m)));
      fetch(`/api/mail/${mail.id}/read`, { method: "POST" }).catch(() => {});
    }
  }

  // 분류 확정/수정은 Gmail 라벨로 저장한다(계정에 종속되므로 다른 기기에서도 동일하게 보인다).
  // categoryOverrides는 서버 응답이 반영되기 전까지의 낙관적 UI 갱신용 캐시일 뿐이다.
  async function updateMailCategory(mail: Mail, category: Category) {
    setCategoryOverrides((prev) => ({ ...prev, [mail.id]: category }));
    try {
      const res = await fetch(`/api/mail/${mail.id}/category`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ category }),
      });
      if (!res.ok) throw new Error();
    } catch {
      alert("분류 저장에 실패했습니다. 잠시 후 다시 시도해주세요.");
    }
  }

  const loadMails = useCallback(() => {
    setLoadingMails(true);
    setMailsError(null);
    const params = new URLSearchParams();
    if (afterDate) params.set("after", afterDate);
    if (beforeDate) params.set("before", beforeDate);
    fetch(`/api/mails?${params.toString()}`)
      .then(async (res) => {
        const data = (await res.json()) as { mails?: Mail[]; truncated?: boolean; error?: string };
        if (!res.ok) throw new Error(data.error ?? "메일을 불러오지 못했습니다.");
        const loaded = data.mails ?? [];
        setMails(loaded);
        setMailsTruncated(!!data.truncated);
        setTones(Object.fromEntries(loaded.map((m) => [m.id, m.tone])));
        setSelected({});
        if (loaded.some((m) => m.classificationFailed)) {
          setShowMisclassifiedModal(true);
        }
      })
      .catch((err: Error) => setMailsError(err.message))
      .finally(() => setLoadingMails(false));
  }, [afterDate, beforeDate]);

  useEffect(() => {
    if (status !== "authenticated") return;
    loadMails();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);

  function categoryOf(mail: Mail): Category {
    return categoryOverrides[mail.id] ?? mail.category;
  }

  const failedMails = useMemo(() => mails.filter((m) => m.classificationFailed), [mails]);

  const counts = useMemo(() => {
    const base: Record<Tab, number> = { 전체: mails.length, 업무성: 0, 개인용: 0, 정보성: 0, 광고성: 0 };
    for (const m of mails) base[categoryOverrides[m.id] ?? m.category] += 1;
    return base;
  }, [mails, categoryOverrides]);

  const visibleMails = mails
    .filter((m) => activeTab === "전체" || (categoryOverrides[m.id] ?? m.category) === activeTab)
    .filter((m) => {
      const q = senderFilter.trim().toLowerCase();
      return q === "" || m.from.toLowerCase().includes(q);
    })
    .filter((m) => !unreadOnly || m.isUnread);

  async function fetchQuestions(mail: Mail) {
    setQuestions((prev) => ({ ...prev, [mail.id]: { status: "loading" } }));
    try {
      const res = await fetch("/api/questions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ from: mail.from, subject: mail.subject, body: mail.bodyText }),
      });
      const data = (await res.json()) as { questions?: string[]; error?: string };
      if (!res.ok) throw new Error(data.error ?? "질문 생성 실패");
      const items = data.questions ?? [];
      setQuestions((prev) => ({ ...prev, [mail.id]: { status: "done", items } }));
      setAnswers((prev) => ({ ...prev, [mail.id]: items.map(() => "") }));
    } catch (err) {
      setQuestions((prev) => ({
        ...prev,
        [mail.id]: { status: "error", error: err instanceof Error ? err.message : undefined },
      }));
    }
  }

  async function generateDraft(mail: Mail) {
    setDrafts((prev) => ({ ...prev, [mail.id]: { status: "loading" } }));
    setSendStates((prev) => ({ ...prev, [mail.id]: { status: "idle" } }));
    const questionItems = questions[mail.id]?.items ?? [];
    const mailAnswers = answers[mail.id] ?? [];
    try {
      const res = await fetch("/api/draft", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messageId: mail.id,
          from: mail.from,
          subject: mail.subject,
          body: mail.bodyText,
          tone: tones[mail.id] ?? mail.tone,
          language: languages[mail.id] ?? "한국어",
          answers: questionItems.map((q, i) => ({ question: q, answer: mailAnswers[i] ?? "" })),
        }),
      });
      const data = (await res.json()) as { draftText?: string; draftId?: string; error?: string };
      if (!res.ok) throw new Error(data.error ?? "초안 생성 실패");
      setDrafts((prev) => ({
        ...prev,
        [mail.id]: { status: "done", text: data.draftText, draftId: data.draftId },
      }));
      setDraftEdits((prev) => ({ ...prev, [mail.id]: data.draftText ?? "" }));
    } catch (err) {
      setDrafts((prev) => ({
        ...prev,
        [mail.id]: { status: "error", text: err instanceof Error ? err.message : undefined },
      }));
    }
  }

  async function sendDraft(mail: Mail) {
    const draft = drafts[mail.id];
    if (!draft?.draftId) return;
    const bodyText = draftEdits[mail.id] ?? draft.text ?? "";
    setSendStates((prev) => ({ ...prev, [mail.id]: { status: "sending" } }));
    try {
      const res = await fetch("/api/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ draftId: draft.draftId, messageId: mail.id, bodyText }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? "발송 실패");
      setSendStates((prev) => ({ ...prev, [mail.id]: { status: "sent" } }));
    } catch (err) {
      setSendStates((prev) => ({
        ...prev,
        [mail.id]: { status: "error", error: err instanceof Error ? err.message : undefined },
      }));
    }
  }

  async function deleteMail(mail: Mail) {
    if (!confirm(`"${mail.subject}" 메일을 삭제(휴지통으로 이동)할까요?`)) return;
    setDeleting((prev) => ({ ...prev, [mail.id]: true }));
    try {
      const res = await fetch(`/api/mail/${mail.id}`, { method: "DELETE" });
      if (!res.ok) throw new Error("삭제 실패");
      setMails((prev) => prev.filter((m) => m.id !== mail.id));
    } catch {
      setDeleting((prev) => ({ ...prev, [mail.id]: false }));
      alert("메일 삭제에 실패했습니다.");
    }
  }

  function toggleSelect(id: string) {
    setSelected((prev) => ({ ...prev, [id]: !prev[id] }));
  }

  const selectedIds = Object.keys(selected).filter((id) => selected[id]);
  const allVisibleSelected = visibleMails.length > 0 && visibleMails.every((m) => selected[m.id]);

  function toggleSelectAll() {
    setSelected((prev) => {
      const next = { ...prev };
      for (const m of visibleMails) next[m.id] = !allVisibleSelected;
      return next;
    });
  }

  async function deleteSelectedMails() {
    if (selectedIds.length === 0) return;
    if (!confirm(`선택한 메일 ${selectedIds.length}통을 삭제(휴지통으로 이동)할까요?`)) return;
    setBulkDeleting(true);
    const results = await Promise.allSettled(
      selectedIds.map((id) => fetch(`/api/mail/${id}`, { method: "DELETE" }))
    );
    const succeededIds = selectedIds.filter(
      (_, i) => results[i].status === "fulfilled" && (results[i] as PromiseFulfilledResult<Response>).value.ok
    );
    setMails((prev) => prev.filter((m) => !succeededIds.includes(m.id)));
    setSelected({});
    setBulkDeleting(false);
    const failedCount = selectedIds.length - succeededIds.length;
    if (failedCount > 0) alert(`${failedCount}통은 삭제에 실패했습니다.`);
  }

  const composeMail = mails.find((m) => m.id === composeMailId) ?? null;

  return (
    <main className="flex-1 max-w-5xl mx-auto w-full px-6 py-10">
      <header className="flex items-center justify-between mb-8 gap-4">
        <div className="flex items-center gap-4">
          <Image src="/logo-black.png" alt="INNOCEAN" width={140} height={22} className="h-5 w-auto" priority />
          <span className="w-px h-8 bg-ino-medium-gray/50" aria-hidden />
          <div>
            <h1 className="text-xl font-bold tracking-tight">이노인박스</h1>
            <p className="text-sm text-ino-gray">다량의 메일로 고통받고 있는 이노시안을 위한 메일 집사</p>
          </div>
        </div>
        {status === "authenticated" ? (
          <button
            onClick={() => signOut()}
            className="text-xs px-2 py-1 rounded border border-ino-medium-gray hover:bg-ino-light-gray shrink-0"
          >
            로그아웃
          </button>
        ) : null}
      </header>

      {showMisclassifiedModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white rounded-xl shadow-xl max-w-lg w-full max-h-[80vh] overflow-y-auto p-6 space-y-4">
            <div>
              <h2 className="text-lg font-bold">자동 분류에 실패한 메일이 있어요</h2>
              <p className="text-sm text-ino-gray mt-1">
                아래 메일은 AI가 자동으로 분류하지 못했어요. 알맞은 분류를 선택해주세요.
              </p>
            </div>
            <div className="space-y-3">
              {failedMails.map((mail) => (
                <div key={mail.id} className="border border-ino-medium-gray/50 rounded-lg p-3 flex items-center gap-3">
                  <p className="text-sm font-medium truncate flex-1">{mail.subject}</p>
                  <select
                    value={categoryOverrides[mail.id] ?? mail.category}
                    onChange={(e) => updateMailCategory(mail, e.target.value as Category)}
                    className="text-sm border border-ino-medium-gray/60 rounded px-2 py-1 shrink-0"
                  >
                    {CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
            </div>
            <div className="flex justify-end">
              <button
                onClick={() => setShowMisclassifiedModal(false)}
                className="text-sm px-4 py-2 rounded bg-ino-black text-white font-medium hover:opacity-90"
              >
                확인
              </button>
            </div>
          </div>
        </div>
      )}

      {composeMail &&
        (() => {
          const mail = composeMail;
          const draft = drafts[mail.id] ?? { status: "idle" as const };
          const sendState = sendStates[mail.id] ?? { status: "idle" as const };
          const qState = questions[mail.id];
          const hasQuestions = qState?.status === "done" && (qState.items?.length ?? 0) > 0;

          return (
            <div
              className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
              onClick={() => setComposeMailId(null)}
            >
              <div
                onClick={(e) => e.stopPropagation()}
                className="bg-white rounded-xl shadow-xl max-w-xl w-full max-h-[85vh] overflow-y-auto p-6 space-y-4"
              >
                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <h2 className="text-lg font-bold text-ino-blue">AI 메일 작성하기</h2>
                    <p className="text-sm text-ino-gray mt-0.5 truncate">{mail.subject}</p>
                  </div>
                  <button
                    onClick={() => setComposeMailId(null)}
                    className="text-ino-gray hover:text-ino-black text-2xl leading-none shrink-0"
                    aria-label="닫기"
                  >
                    ×
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <select
                    value={languages[mail.id] ?? "한국어"}
                    onChange={(e) => setLanguages((prev) => ({ ...prev, [mail.id]: e.target.value as Language }))}
                    className="text-sm border border-ino-medium-gray/60 rounded px-2 py-1.5"
                  >
                    {LANGUAGES.map((l) => (
                      <option key={l} value={l}>
                        {l}
                      </option>
                    ))}
                  </select>
                  <select
                    value={tones[mail.id] ?? mail.tone}
                    onChange={(e) => setTones((prev) => ({ ...prev, [mail.id]: e.target.value as Tone }))}
                    className="text-sm border border-ino-medium-gray/60 rounded px-2 py-1.5"
                  >
                    {TONES.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-2">
                  {(qState?.status ?? "idle") === "idle" && (
                    <button
                      onClick={() => fetchQuestions(mail)}
                      className="text-sm px-3 py-2 rounded border border-ino-blue text-ino-blue font-medium hover:bg-ino-blue-light"
                    >
                      답장에 필요한 질문 받기 (선택)
                    </button>
                  )}
                  {qState?.status === "loading" && <p className="text-sm text-ino-gray">질문을 준비하는 중...</p>}
                  {qState?.status === "error" && (
                    <p className="text-sm text-red-700">
                      질문 생성 실패{qState.error ? `: ${qState.error}` : ""}. 질문 없이 바로 작성할 수 있어요.
                    </p>
                  )}
                  {qState?.status === "done" && (qState.items?.length ?? 0) === 0 && (
                    <p className="text-sm text-ino-gray">특별히 확인할 내용은 없어 보여요. 바로 초안을 작성할게요.</p>
                  )}
                  {hasQuestions && (
                    <div className="space-y-3">
                      {qState!.items!.map((q, i) => (
                        <div key={i} className="space-y-1">
                          <p className="text-sm font-semibold text-ino-black">
                            Q{i + 1}. {q}
                          </p>
                          <textarea
                            value={answers[mail.id]?.[i] ?? ""}
                            onChange={(e) =>
                              setAnswers((prev) => {
                                const items = qState?.items ?? [];
                                const next = [...(prev[mail.id] ?? items.map(() => ""))];
                                next[i] = e.target.value;
                                return { ...prev, [mail.id]: next };
                              })
                            }
                            rows={2}
                            placeholder="답변 입력 (비워두면 생략)"
                            className="w-full text-sm rounded p-2 border border-ino-medium-gray/60"
                          />
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <button
                  onClick={() => generateDraft(mail)}
                  disabled={draft.status === "loading"}
                  className="w-full text-sm px-3 py-2 rounded bg-ino-black text-white font-bold hover:opacity-90 disabled:opacity-50"
                >
                  {draft.status === "loading" ? "작성 중..." : hasQuestions ? "답변 반영해서 초안 작성" : "초안 작성하기"}
                </button>
                {draft.status === "error" && (
                  <p className="text-sm text-red-700">초안 생성 실패{draft.text ? `: ${draft.text}` : ""}</p>
                )}

                {draft.status === "done" && (
                  <div className="space-y-2 pt-2 border-t border-ino-medium-gray/40">
                    <textarea
                      value={draftEdits[mail.id] ?? draft.text ?? ""}
                      onChange={(e) => setDraftEdits((prev) => ({ ...prev, [mail.id]: e.target.value }))}
                      rows={10}
                      disabled={sendState.status === "sending" || sendState.status === "sent"}
                      className="w-full text-sm leading-relaxed whitespace-pre-wrap bg-white border border-ino-medium-gray/60 rounded p-3 disabled:opacity-70"
                    />
                    <div className="flex items-center gap-2 flex-wrap">
                      <button
                        onClick={() => sendDraft(mail)}
                        disabled={sendState.status === "sending" || sendState.status === "sent"}
                        className="text-sm px-4 py-2 rounded bg-ino-black text-white font-bold hover:opacity-90 disabled:opacity-50"
                      >
                        {sendState.status === "sending"
                          ? "발송 중..."
                          : sendState.status === "sent"
                            ? "발송 완료"
                            : "이대로 발송하기"}
                      </button>
                      <span className="text-xs text-ino-gray">
                        Drafts에도 저장되어 Gmail에서 직접 검토·발송할 수 있습니다.
                      </span>
                      {sendState.status === "error" && (
                        <span className="text-xs text-red-700">
                          발송 실패{sendState.error ? `: ${sendState.error}` : ""}
                        </span>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          );
        })()}

      {status === "loading" && <p className="text-sm text-ino-gray text-center mt-20">세션 확인 중...</p>}

      {status === "unauthenticated" && (
        <div className="flex flex-col items-center text-center mt-12 md:mt-20 px-4">
          <h2 className="text-3xl md:text-4xl font-bold tracking-tight leading-tight">
            메일함을
            <br />
            연결하세요
          </h2>
          <p className="text-sm text-ino-gray mt-3 mb-10">
            어떤 메일 계정으로 이노인박스를 시작할까요
          </p>

          <div className="w-full max-w-sm bg-white border border-ino-medium-gray/40 rounded-2xl shadow-sm p-6 space-y-3">
            <button
              onClick={() => signIn("google")}
              className="w-full flex items-center justify-center gap-3 px-4 py-3 rounded-lg border border-ino-medium-gray/60 bg-white text-sm font-medium hover:bg-ino-light-gray transition-colors"
            >
              <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden>
                <path
                  fill="#4285F4"
                  d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.92c1.7-1.57 2.68-3.88 2.68-6.62z"
                />
                <path
                  fill="#34A853"
                  d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.92-2.26c-.81.54-1.84.86-3.04.86-2.34 0-4.32-1.58-5.03-3.7H.98v2.33A9 9 0 0 0 9 18z"
                />
                <path
                  fill="#FBBC05"
                  d="M3.97 10.72A5.4 5.4 0 0 1 3.69 9c0-.6.1-1.18.28-1.72V4.95H.98A9 9 0 0 0 0 9c0 1.45.35 2.83.98 4.05l2.99-2.33z"
                />
                <path
                  fill="#EA4335"
                  d="M9 3.58c1.32 0 2.51.45 3.44 1.35l2.58-2.58A8.6 8.6 0 0 0 9 0 9 9 0 0 0 .98 4.95l2.99 2.33C4.68 5.16 6.66 3.58 9 3.58z"
                />
              </svg>
              Google로 계속하기
            </button>

            <div className="flex items-center gap-3 py-1">
              <div className="flex-1 h-px bg-ino-medium-gray/40" />
              <span className="text-xs text-ino-gray">또는</span>
              <div className="flex-1 h-px bg-ino-medium-gray/40" />
            </div>

            <button
              onClick={() => signIn("microsoft-entra-id")}
              className="w-full flex items-center justify-center gap-3 px-4 py-3 rounded-lg border border-ino-medium-gray/60 bg-white text-sm font-medium hover:bg-ino-light-gray transition-colors"
            >
              <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden>
                <rect x="0" y="0" width="8.5" height="8.5" fill="#F25022" />
                <rect x="9.5" y="0" width="8.5" height="8.5" fill="#7FBA00" />
                <rect x="0" y="9.5" width="8.5" height="8.5" fill="#00A4EF" />
                <rect x="9.5" y="9.5" width="8.5" height="8.5" fill="#FFB900" />
              </svg>
              Outlook으로 계속하기
            </button>

            <button
              disabled
              className="w-full flex items-center justify-center gap-2 px-4 py-3 rounded-lg border border-ino-medium-gray/40 bg-ino-light-gray text-sm font-medium text-ino-gray cursor-not-allowed"
            >
              Naver로 계속하기
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-ino-medium-gray/40 text-ino-dark-gray">
                준비 중
              </span>
            </button>
          </div>
        </div>
      )}

      {status === "authenticated" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <label className="block text-xs text-ino-gray mb-1">시작일</label>
              <input
                type="date"
                value={afterDate}
                onChange={(e) => setAfterDate(e.target.value)}
                className="text-sm border border-ino-medium-gray/60 rounded px-2 py-1.5"
              />
            </div>
            <div>
              <label className="block text-xs text-ino-gray mb-1">종료일</label>
              <input
                type="date"
                value={beforeDate}
                onChange={(e) => setBeforeDate(e.target.value)}
                className="text-sm border border-ino-medium-gray/60 rounded px-2 py-1.5"
              />
            </div>
            <button
              onClick={loadMails}
              disabled={loadingMails}
              className="text-sm px-4 py-1.5 rounded bg-ino-black text-white font-medium hover:opacity-90 disabled:opacity-50"
            >
              {loadingMails ? "불러오는 중..." : "조회"}
            </button>
            <div className="flex-1 min-w-[200px]">
              <label className="block text-xs text-ino-gray mb-1">발신자 검색</label>
              <input
                type="text"
                value={senderFilter}
                onChange={(e) => setSenderFilter(e.target.value)}
                placeholder="이름 또는 이메일로 필터"
                className="w-full text-sm border border-ino-medium-gray/60 rounded px-2 py-1.5"
              />
            </div>
            <label className="flex items-center gap-1.5 text-sm text-ino-dark-gray pb-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={unreadOnly}
                onChange={(e) => setUnreadOnly(e.target.checked)}
                className="cursor-pointer"
              />
              안읽은 메일만
            </label>
          </div>
          {mailsTruncated && (
            <p className="text-xs text-ino-gray">
              선택한 기간의 메일이 매우 많아 최근 500통까지만 표시했어요. 필요하면 기간을 나눠서 조회해주세요.
            </p>
          )}

          <div className="flex gap-1 border-b border-ino-medium-gray/60">
            {TABS.map((tab) => {
              const isActive = activeTab === tab;
              return (
                <button
                  key={tab}
                  onClick={() => setActiveTab(tab)}
                  className={`text-sm px-4 py-2 rounded-t-md border border-b-0 transition-colors ${
                    isActive
                      ? "bg-white border-ino-medium-gray/60 text-ino-black font-bold -mb-px"
                      : "bg-ino-light-gray border-transparent text-ino-gray font-medium mt-1 hover:bg-ino-medium-gray/20"
                  }`}
                >
                  {tab} ({counts[tab]})
                </button>
              );
            })}
          </div>

          {loadingMails && <p className="text-sm text-ino-gray">최근 메일을 읽고 분류하는 중...</p>}
          {mailsError && (
            <p className="text-sm text-red-700 bg-red-50 border border-red-200 rounded p-3">{mailsError}</p>
          )}
          {!loadingMails && !mailsError && visibleMails.length === 0 && (
            <p className="text-sm text-ino-gray">해당하는 메일이 없습니다.</p>
          )}

          {selectedIds.length > 0 && (
            <div className="flex items-center gap-3 px-4 py-2 bg-ino-blue-light border border-ino-blue/30 rounded-md">
              <p className="text-sm text-ino-blue font-medium flex-1">{selectedIds.length}통 선택됨</p>
              <button
                onClick={() => setSelected({})}
                className="text-xs px-2 py-1 rounded border border-ino-medium-gray/60 text-ino-gray hover:bg-white"
              >
                선택 해제
              </button>
              <button
                onClick={deleteSelectedMails}
                disabled={bulkDeleting}
                className="text-xs px-3 py-1.5 rounded bg-red-700 text-white font-medium hover:opacity-90 disabled:opacity-50"
              >
                {bulkDeleting ? "삭제 중..." : "선택 삭제"}
              </button>
            </div>
          )}

          <div className="space-y-2">
            {/* 리스트 헤더 */}
            <div className="hidden md:flex items-center gap-3 px-4 py-2 bg-ino-light-gray rounded-md text-xs font-medium text-ino-gray">
              <input
                type="checkbox"
                checked={allVisibleSelected}
                onChange={toggleSelectAll}
                className="shrink-0 cursor-pointer"
                aria-label="전체 선택"
              />
              <span className="w-16 shrink-0">분류</span>
              <span className="flex-1">제목 / 보낸사람</span>
              <span className="w-32 shrink-0 text-right">수신일시</span>
              <span className="w-16 shrink-0 text-right">관리</span>
            </div>

            {visibleMails.map((mail) => {
              const draft = drafts[mail.id] ?? { status: "idle" as const };
              const currentCategory = categoryOf(mail);
              const canCompose = currentCategory !== "광고성";
              const { name: senderName, email: senderEmail } = parseFrom(mail.from);
              const isOpen = !!expanded[mail.id];

              return (
                <div key={mail.id} className="flex flex-col md:flex-row items-start gap-3">
                  <div
                    className={`flex-1 min-w-0 w-full rounded-lg border overflow-hidden transition-colors ${
                      isOpen ? "bg-ino-light-gray border-ino-medium-gray" : "bg-white border-ino-medium-gray/50"
                    }`}
                  >
                    {/* 헤드 (평소 흰색, 클릭시 Light Gray 확장) */}
                    <div
                      onClick={() => openMail(mail)}
                      className="flex items-center gap-3 px-4 py-3 cursor-pointer select-none"
                    >
                      <input
                        type="checkbox"
                        checked={!!selected[mail.id]}
                        onChange={() => toggleSelect(mail.id)}
                        onClick={(e) => e.stopPropagation()}
                        className="shrink-0 cursor-pointer"
                        aria-label="메일 선택"
                      />
                      {mail.isUnread && <span className="w-2 h-2 rounded-full bg-ino-blue shrink-0" aria-hidden />}
                      <CategorySelect value={currentCategory} onChange={(c) => updateMailCategory(mail, c)} />
                      <div className="flex-1 min-w-0">
                        <p className={`truncate ${mail.isUnread ? "font-bold text-ino-black" : "font-medium text-ino-black/70"}`}>
                          {mail.subject}
                        </p>
                        <p className={`text-xs truncate ${mail.isUnread ? "font-semibold text-ino-black" : "text-ino-gray"}`}>
                          {senderName}
                        </p>
                      </div>
                      {mail.hasReplied && (
                        <span className="text-xs px-2 py-0.5 rounded border border-green-600/40 bg-green-50 text-green-700 shrink-0">
                          답변완료
                        </span>
                      )}
                      <span className="text-xs font-medium text-ino-dark-gray shrink-0 whitespace-nowrap">
                        {formatMailDate(mail.date)}
                      </span>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          deleteMail(mail);
                        }}
                        disabled={deleting[mail.id]}
                        className="text-xs px-2 py-1 rounded border shrink-0 disabled:opacity-50 border-ino-medium-gray/50 text-ino-gray hover:text-red-700 hover:border-red-200"
                      >
                        {deleting[mail.id] ? "삭제 중..." : "삭제"}
                      </button>
                    </div>

                    {/* 확장 패널 (Innocean Light Gray 배경) */}
                    {isOpen && (
                      <div
                        onClick={(e) => e.stopPropagation()}
                        className="px-4 pb-4 border-t border-ino-medium-gray/40 pt-3 space-y-2"
                      >
                        <p className="text-xs text-ino-gray">
                          {senderEmail} · {formatMailDate(mail.date)} 수신
                        </p>
                        <p className="text-base leading-relaxed text-ino-black/85">{mail.summary}</p>

                        <button
                          onClick={() => setShowFullBody((prev) => ({ ...prev, [mail.id]: !prev[mail.id] }))}
                          className="text-xs text-ino-gray underline decoration-dotted hover:text-ino-black"
                        >
                          {showFullBody[mail.id] ? "메일 원문 접기" : "메일 전체 보기"}
                        </button>

                        {showFullBody[mail.id] && (
                          <p className="text-sm leading-relaxed text-ino-black/75 whitespace-pre-wrap border border-ino-medium-gray/40 bg-white rounded p-3 max-h-96 overflow-y-auto">
                            {mail.fullBodyText || mail.bodyText || mail.snippet}
                          </p>
                        )}

                        {mail.attachments.length > 0 && (
                          <div className="flex flex-wrap gap-2 pt-1">
                            {mail.attachments.map((att) => (
                              <a
                                key={att.attachmentId}
                                href={`/api/attachment?messageId=${mail.id}&attachmentId=${att.attachmentId}&filename=${encodeURIComponent(att.filename)}&mimeType=${encodeURIComponent(att.mimeType)}`}
                                download={att.filename}
                                className="text-xs px-2 py-1 rounded border border-ino-medium-gray/60 bg-white hover:bg-ino-medium-gray/10"
                              >
                                📎 {att.filename} ({formatSize(att.size)}) 저장
                              </a>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {/* 액션아이템 + AI 메일 작성하기 진입 버튼 (파란 그라데이션 박스, 회색 카드와 별도) */}
                  {isOpen && (
                    <div className="w-full md:w-[300px] shrink-0 rounded-xl p-4 space-y-4 text-white bg-gradient-to-br from-ino-blue to-[#001233] shadow-[0_10px_30px_-8px_rgba(0,61,166,0.55)] ring-1 ring-white/10">
                      <div>
                        <p className="text-xs font-bold uppercase tracking-wide text-white/70 mb-2">
                          My Action Item
                        </p>
                        {mail.suggestedActions.length > 0 ? (
                          <ul className="space-y-2">
                            {mail.suggestedActions.map((action, i) => (
                              <li key={i} className="flex items-start gap-2 text-base font-bold leading-snug">
                                <span className="mt-0.5 shrink-0">▸</span>
                                <span>{action}</span>
                              </li>
                            ))}
                          </ul>
                        ) : (
                          <p className="text-xs text-white/50">해당 없음</p>
                        )}
                      </div>

                      <div className="border-t border-white/20 pt-3">
                        <p className="text-xs font-bold uppercase tracking-wide text-white/70 mb-2">
                          AI 메일 작성하기
                        </p>
                        {canCompose ? (
                          <button
                            onClick={() => setComposeMailId(mail.id)}
                            className="w-full text-sm px-3 py-2 rounded bg-white text-ino-blue font-bold hover:opacity-90"
                          >
                            {draft.status === "done" ? "초안 확인 / 수정하기" : "메일 작성하기"}
                          </button>
                        ) : (
                          <p className="text-xs text-white/50">해당 없음</p>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </main>
  );
}
