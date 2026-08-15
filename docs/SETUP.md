# 새 컴퓨터 세팅 가이드

Claude Code 설치부터 이노인박스가 `localhost:3000`에서 뜨는 것까지 순서대로.
처음부터 끝까지 대략 20~30분 (대부분 OAuth 클라이언트 발급 대기 시간).

옮겨야 하는 값은 **하나도 없다**. 아래 값들은 전부 각 발급처에서 새로 받으면 되고,
이전 컴퓨터의 파일을 복사해올 필요가 없다.

---

## 1. Claude Code 설치

| OS | 명령어 |
| --- | --- |
| macOS / Linux / WSL | `curl -fsSL https://claude.ai/install.sh \| bash` |
| Windows PowerShell | `irm https://claude.ai/install.ps1 \| iex` |
| macOS (Homebrew) | `brew install --cask claude-code` |

설치 확인:

```bash
claude --version   # 예: 2.1.211 (Claude Code)
claude doctor      # 설치·설정 상태 진단
```

> Windows에서 네이티브로 쓸 거면 [Git for Windows](https://git-scm.com/downloads/win)도 같이 깔아두는 게 좋다.
> 없으면 Claude Code가 Bash 대신 PowerShell로 명령을 실행한다.

## 2. 로그인

아무 디렉터리에서나 `claude`를 실행하면 브라우저가 열리고 로그인이 진행된다.
Claude Pro / Max / Team / Enterprise 계정이 필요하다 (무료 플랜은 Claude Code 미포함).

```bash
claude
```

한 번 로그인하면 `~/.claude.json`에 저장되므로 이 컴퓨터에서 다시 할 필요는 없다.

## 3. 저장소 클론

```bash
git clone https://github.com/jinjunghwa13-creator/inno-box-email-butler.git
cd inno-box-email-butler
```

이 저장소에는 `.claude/settings.json`이 들어 있어서, 클론만 하면 프로젝트용 Claude Code 설정
(자주 쓰는 npm·git 명령 자동 허용, `.env.local` 읽기 차단)이 자동으로 적용된다.

## 4. 프로젝트 초기 세팅

```bash
bash scripts/setup.sh
```

이 스크립트가 하는 일:

- Node 20 이상인지 확인 (없으면 [nodejs.org](https://nodejs.org)에서 LTS 설치)
- `npm install`
- `.env.example` → `.env.local` 복사
- `AUTH_SECRET` 자동 생성 (컴퓨터마다 새로 만들면 되는 값이라 공유 불필요)
- 아직 안 채운 값 목록 출력

여러 번 실행해도 안전하다. 이미 채워둔 `.env.local`은 건드리지 않는다.

## 5. 발급받아 채워야 하는 값

`.env.local`을 열어 아래 값을 채운다. 각 항목의 자세한 콘솔 조작 순서는 [README](../README.md)에 있다.

### 5-1. Gemini API 키 (필수, 1분)

[aistudio.google.com/apikey](https://aistudio.google.com/apikey) → Create API key → `AIza...`

```
GEMINI_API_KEY=AIza...
```

### 5-2. Google OAuth 클라이언트 (필수, 10분)

[Google Cloud Console](https://console.cloud.google.com/)에서:

1. 프로젝트 생성 (또는 기존 프로젝트 선택)
2. **API 및 서비스 > 라이브러리** → Gmail API 사용 설정
3. **OAuth 동의 화면** → User Type 외부 → **테스트 사용자에 본인 Gmail 주소 추가**
   (이 단계를 빼먹으면 로그인 시 차단된다)
4. **사용자 인증 정보 > OAuth 클라이언트 ID** → 웹 애플리케이션
   - 승인된 리디렉션 URI: `http://localhost:3000/api/auth/callback/google`

```
GOOGLE_CLIENT_ID=...apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=GOCSPX-...
```

> 이전 컴퓨터에서 쓰던 클라이언트를 그대로 재사용해도 된다 — 리디렉션 URI가 같은 `localhost:3000`이라
> Google Cloud Console에서 클라이언트 시크릿만 다시 확인하면 된다. 시크릿을 잃어버렸으면
> 같은 클라이언트에서 새 시크릿을 추가로 발급할 수 있다.

### 5-3. Microsoft / Outlook (선택)

비워두면 Outlook 로그인 버튼이 "준비 중"으로 비활성 상태를 유지한다
(`src/auth.ts`의 `hasMicrosoftCredentials`가 false가 되면서 provider 자체가 등록되지 않는다).
Gmail만 쓸 거면 그냥 넘어가도 된다.

설정하려면 [portal.azure.com](https://portal.azure.com) → Microsoft Entra ID → App registrations에서
리디렉션 URI를 `http://localhost:3000/api/auth/callback/microsoft-entra-id`로 등록하고:

```
MICROSOFT_CLIENT_ID=...
MICROSOFT_CLIENT_SECRET=...
MICROSOFT_TENANT_ID=common
```

## 6. 실행

```bash
npm run dev
```

http://localhost:3000 접속 → Google 계정으로 로그인.

`scripts/setup.sh`를 다시 돌리면 아직 비어 있는 값이 있는지 확인해준다.

---

## 자주 걸리는 것들

**`Warning: Ignoring extra certs from '.certs/all_root_bundle.pem'`**
`npm run dev`가 사내망 TLS 프록시용 인증서 번들을 참조하는데, 그 디렉터리는 `.gitignore` 대상이라
새 컴퓨터에는 없다. 사내망이 아니면 **무시해도 되는 경고**이고 개발 서버는 정상 동작한다.
사내망에서 `npm install`이 SSL 오류로 깨진다면 이전 컴퓨터에서 `.certs/`와 `.npmrc`를 그대로 복사해온다.

**로그인 시 "액세스 차단됨" / `access_denied`**
Google OAuth 동의 화면이 "테스트" 상태라 테스트 사용자로 등록된 이메일만 로그인된다.
5-2의 3번에서 본인 주소를 추가했는지 확인.

**`redirect_uri_mismatch`**
Google Cloud Console의 승인된 리디렉션 URI가 `http://localhost:3000/api/auth/callback/google`과
정확히 일치해야 한다 (끝의 슬래시, http/https, 포트 번호까지).

**포트 3000이 이미 사용 중**
리디렉션 URI가 3000번 포트로 고정돼 있어서 다른 포트를 쓰면 OAuth가 깨진다.
3000번을 쓰는 프로세스를 먼저 종료하는 쪽이 낫다.

---

## (선택) Claude Code 개인 설정

프로젝트 설정은 저장소에 들어 있으니 그대로 따라온다. 여기에 개인 취향을 더하려면
`~/.claude/settings.json`을 만든다 — 이 파일은 이 컴퓨터에만 적용되고 저장소와 무관하다.

```json
{
  "$schema": "https://json.schemastore.org/claude-code-settings.json",
  "theme": "dark",
  "language": "korean",
  "autoUpdatesChannel": "latest"
}
```

테마·모델 같은 단순 항목은 파일을 직접 고치는 대신 Claude Code 안에서 `/config`로 바꾸는 게 편하다.

프로젝트에 MCP 서버를 붙이고 싶으면 저장소 루트에 `.mcp.json`을 만들면 되고,
개인용으로만 쓸 거면 `claude mcp add`로 등록한다.
