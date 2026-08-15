# 이노인박스

Gmail/Outlook 받은 메일을 읽어 답변이 필요한 항목을 정리하고, 어투(완전 사적 / 중대 비즈니스 / 가벼운 비즈니스)에
맞춰 답장 초안을 자동으로 작성해 임시보관함에 저장하는 웹앱. 발송은 항상 메일함에서 직접 검수 후 사람이 누른다.

> **새 컴퓨터에서 처음 세팅한다면** → [docs/SETUP.md](docs/SETUP.md)
> (Claude Code 설치 → 클론 → `bash scripts/setup.sh` → 값 채우기 → 실행)
> 아래 1~3번은 각 값의 발급 절차 상세다.

## 1. Google OAuth 클라이언트 발급 (최초 1회)

1. [Google Cloud Console](https://console.cloud.google.com/)에서 새 프로젝트 생성 (또는 기존 프로젝트 선택)
2. `API 및 서비스 > 라이브러리`에서 **Gmail API** 사용 설정
3. `API 및 서비스 > OAuth 동의 화면`
   - User Type: 외부(External)
   - 테스트 사용자에 본인 Gmail 주소 추가 (이 단계 안 하면 로그인 시 차단됨). 이 앱은 제한된 스코프를
     쓰기 때문에 "게시(Publish)"로 전환하려면 Google 보안 심사(CASA)가 필요하다 — 테스트 사용자 등록이
     현실적인 유일한 방법이다.
4. `API 및 서비스 > 사용자 인증 정보 > 사용자 인증 정보 만들기 > OAuth 클라이언트 ID`
   - 애플리케이션 유형: 웹 애플리케이션
   - 승인된 리디렉션 URI: `http://localhost:3000/api/auth/callback/google`
5. 발급된 클라이언트 ID/보안 비밀번호를 `.env.local`의 `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`에 입력

## 2. Microsoft Entra ID 앱 등록 (Outlook 연동, 최초 1회)

개인 Outlook.com 계정 기준으로 설정한다 (tenant `common` — 개인 계정과 조직 계정 모두 로그인 가능).
Google과 달리 사전 등록된 테스트 사용자 제한이 없어서, 개인 계정이면 누구나 "확인되지 않은 앱" 경고만
넘기면 바로 로그인·동의할 수 있다.

1. [portal.azure.com](https://portal.azure.com) → Microsoft Entra ID → App registrations → New registration
   - 이름: 이노인박스
   - 지원 계정 유형: "모든 조직 디렉터리의 계정과 개인 Microsoft 계정"
   - 리디렉션 URI (웹): `http://localhost:3000/api/auth/callback/microsoft-entra-id`
     (배포 시 실제 도메인의 `/api/auth/callback/microsoft-entra-id`도 함께 등록)
2. Certificates & secrets → New client secret → 값(value)을 그 자리에서 복사(한 번만 보임) → `MICROSOFT_CLIENT_SECRET`
3. Overview → Application (client) ID 복사 → `MICROSOFT_CLIENT_ID`
4. API permissions → Add a permission → Microsoft Graph → Delegated permissions →
   `Mail.Read`, `Mail.ReadWrite`, `Mail.Send`, `offline_access`, `openid`, `profile`, `email`, `User.Read` 추가
   (개인 계정은 본인이 로그인하면서 직접 동의하므로 admin consent 불필요. 회사 M365 계정으로 테스트할
   경우 조직의 동의 정책에 따라 관리자 승인이 필요할 수 있음)
5. 발급된 값들을 `.env.local`의 `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET`, `MICROSOFT_TENANT_ID`(기본값 `common`)에 입력

## 3. Gemini API 키

[aistudio.google.com/apikey](https://aistudio.google.com/apikey)에서 "Create API key"로 발급받은 키(`AIza...`)를
`.env.local`의 `GEMINI_API_KEY`에 입력. 무료 티어로 동작하며, 무료 티어는 입력 데이터가 모델 개선에 활용될 수
있으므로 민감한 실무 메일보다는 데모/개인 메일함으로 사용 권장.

## 4. 실행

```bash
npm install
npm run dev
```

http://localhost:3000 접속 후 Google 계정으로 로그인.

Outlook은 백엔드 구현은 완료되어 있으나(위 2번 설정을 마치면 바로 동작), Azure 앱 등록에서
막혀 실제 크레덴셜(`MICROSOFT_CLIENT_ID`/`SECRET`)을 아직 못 받아 UI 버튼은 "준비 중"으로
비활성화해뒀다. `.env.local`에 두 값을 채우고 `src/auth.ts`의 `hasMicrosoftCredentials` 체크가
true가 되면, `src/app/page.tsx`의 Outlook 버튼에서 `disabled`와 "준비 중" 배지를 지우고
`onClick={() => signIn("microsoft-entra-id")}`로 바꾸면 바로 켜진다(Google 버튼과 동일 패턴).

## 구조

- `src/auth.ts` — NextAuth Google(gmail.readonly/compose/modify) + Microsoft Entra ID(Mail.Read/ReadWrite/Send) 설정,
  두 제공자 모두 자체 refresh token 갱신 로직 포함
- `src/lib/mail-shared.ts` — 제공자 공용 타입(`MailSummary` 등)과 순수 함수(`isPromotionalMail`)
- `src/lib/gmail.ts` — Gmail API(googleapis SDK) 구현 — 라벨 기반 분류 저장, RFC822 raw MIME 답장
- `src/lib/outlook.ts` — Microsoft Graph REST 구현(SDK 없이 fetch) — categories 필드 기반 분류 저장, createReply 기반 답장
- `src/lib/mail-provider.ts` — 세션의 로그인 제공자에 맞는 함수 세트를 반환하는 팩토리. API 라우트는 이것만 사용
- `src/lib/gemini.ts` — 이메일 분류(답변 필요 여부·어투) 및 초안 문구 생성 (Gemini API, `gemini-2.5-flash`)
- `src/app/api/mails` — 최근 메일 조회 + 분류
- `src/app/api/draft` — 초안 생성 + 임시보관함 저장
- `src/app/page.tsx` — 대시보드 UI

## 참고

- Google OAuth 동의 화면이 "테스트" 상태라 등록된 이메일만 로그인 가능하다. 로그인 화면에 "안 되면
  이메일을 관리자에게 알려달라"는 안내 문구를 넣어뒀다(`page.tsx`의 미인증 화면 하단) — 채점자 등
  등록 안 된 사람이 왔을 때 다음 행동을 바로 알 수 있게 하기 위함.
- 네이버는 연동하지 않음 — 공개된 메일 읽기/쓰기 API가 없어 로그인만 되고 핵심 기능(메일함 조회·분류·답장)을
  구현할 수 없음.
- Gmail과 Outlook의 구현 차이(직접 코드를 만질 때 주의할 부분):
  - 첨부파일 바이트 인코딩이 다름: Gmail은 base64url, Outlook은 표준 base64.
    `getAttachmentData`가 `{ data, encoding }`을 반환해서 라우트가 인코딩만 보고 디코드한다.
  - 분류 저장 방식이 다름: Gmail 라벨은 `addLabelIds`/`removeLabelIds`로 부분 수정되지만, Outlook
    `categories` 필드는 PATCH가 배열 전체를 덮어쓴다. `setMailCategoryLabel`은 Outlook에서 현재 값을
    먼저 읽고 우리 4종만 교체하는 방식으로 이걸 흡수한다.
  - "답변완료" 판정: Gmail은 같은 스레드 내에서 SENT 라벨을 찾고, Outlook은 별도의 Sent Items 폴더를
    conversationId로 필터링해서 찾는다(Graph에 스레드 객체가 없음).
- `.certs/`, `.npmrc`는 사내망 SSL 인터셉션 우회용 루트 인증서 번들(expense-manager 프로젝트와 동일).
