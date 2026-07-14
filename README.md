# 메일 코파일럿

Gmail 받은 메일을 읽어 답변이 필요한 항목을 정리하고, 어투(완전 사적 / 중대 비즈니스 / 가벼운 비즈니스)에 맞춰
답장 초안을 자동으로 작성해 Gmail 임시보관함에 저장하는 웹앱. 발송은 항상 Gmail에서 직접 검수 후 사람이 누른다.

## 1. Google OAuth 클라이언트 발급 (최초 1회)

1. [Google Cloud Console](https://console.cloud.google.com/)에서 새 프로젝트 생성 (또는 기존 프로젝트 선택)
2. `API 및 서비스 > 라이브러리`에서 **Gmail API** 사용 설정
3. `API 및 서비스 > OAuth 동의 화면`
   - User Type: 외부(External)
   - 테스트 사용자에 본인 Gmail 주소 추가 (이 단계 안 하면 로그인 시 차단됨)
4. `API 및 서비스 > 사용자 인증 정보 > 사용자 인증 정보 만들기 > OAuth 클라이언트 ID`
   - 애플리케이션 유형: 웹 애플리케이션
   - 승인된 리디렉션 URI: `http://localhost:3000/api/auth/callback/google`
5. 발급된 클라이언트 ID/보안 비밀번호를 `.env.local`의 `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`에 입력

## 2. Gemini API 키

[aistudio.google.com/apikey](https://aistudio.google.com/apikey)에서 "Create API key"로 발급받은 키(`AIza...`)를
`.env.local`의 `GEMINI_API_KEY`에 입력. 무료 티어로 동작하며, 무료 티어는 입력 데이터가 모델 개선에 활용될 수
있으므로 민감한 실무 메일보다는 데모/개인 메일함으로 사용 권장.

## 3. 실행

```bash
npm install
npm run dev
```

http://localhost:3000 접속 후 Google 로그인 (본인 개인 Gmail 계정).

## 구조

- `src/auth.ts` — NextAuth Google OAuth 설정 (gmail.readonly, gmail.compose 스코프)
- `src/lib/gmail.ts` — 최근 메일 조회, 답장 초안을 Gmail Drafts로 저장
- `src/lib/gemini.ts` — 이메일 분류(답변 필요 여부·어투) 및 초안 문구 생성 (Gemini API, `gemini-2.5-flash`)
- `src/app/api/mails` — 최근 메일 조회 + 분류
- `src/app/api/draft` — 초안 생성 + Gmail Drafts 저장
- `src/app/page.tsx` — 대시보드 UI

## 참고

- Outlook 연동은 사내 보안 정책상 보류 중. `src/lib/gmail.ts`만 교체하면 되도록 이메일 조회/분류/초안 생성 로직을 분리해둠.
- `.certs/`, `.npmrc`는 사내망 SSL 인터셉션 우회용 루트 인증서 번들(expense-manager 프로젝트와 동일).
