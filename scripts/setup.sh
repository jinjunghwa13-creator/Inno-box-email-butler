#!/usr/bin/env bash
# 새 컴퓨터에서 이노인박스를 돌리기 위한 초기 세팅.
#   bash scripts/setup.sh
# 여러 번 실행해도 안전하다 — 이미 채워둔 .env.local 값은 건드리지 않는다.
set -euo pipefail

cd "$(dirname "$0")/.."

RED=$'\033[31m'; YEL=$'\033[33m'; GRN=$'\033[32m'; DIM=$'\033[2m'; OFF=$'\033[0m'
ok()   { printf '%s✓%s %s\n' "$GRN" "$OFF" "$1"; }
warn() { printf '%s!%s %s\n' "$YEL" "$OFF" "$1"; }
die()  { printf '%s✗%s %s\n' "$RED" "$OFF" "$1" >&2; exit 1; }

# ── 1. Node 버전 확인 ─────────────────────────────────────────────
# Next.js 16 + React 19 는 Node 20 이상을 요구한다.
command -v node >/dev/null 2>&1 || die "Node.js 가 없습니다. https://nodejs.org 에서 LTS 를 설치하세요."
NODE_MAJOR=$(node -p 'process.versions.node.split(".")[0]')
[ "$NODE_MAJOR" -ge 20 ] || die "Node 20 이상이 필요합니다 (현재 $(node -v))."
ok "Node $(node -v)"

# ── 2. 의존성 설치 ────────────────────────────────────────────────
if [ -d node_modules ]; then
  ok "node_modules 존재 — npm install 을 건너뜁니다 (다시 받으려면 rm -rf node_modules)"
else
  echo "${DIM}npm install 중...${OFF}"
  npm install
  ok "의존성 설치 완료"
fi

# ── 3. .env.local 생성 ────────────────────────────────────────────
if [ -f .env.local ]; then
  ok ".env.local 이미 존재 — 그대로 둡니다"
else
  cp .env.example .env.local
  # AUTH_SECRET 은 컴퓨터마다 새로 만들면 되는 값이라 자동 생성한다.
  SECRET=$(openssl rand -base64 32 2>/dev/null || node -e 'console.log(require("crypto").randomBytes(32).toString("base64"))')
  # BSD sed(macOS)와 GNU sed(Linux) 모두에서 동작하도록 임시파일 경유
  awk -v s="$SECRET" '/^AUTH_SECRET=$/ {print "AUTH_SECRET=" s; next} {print}' .env.local > .env.local.tmp
  mv .env.local.tmp .env.local
  ok ".env.local 생성 + AUTH_SECRET 자동 생성"
fi

# ── 4. 아직 안 채운 값 알려주기 ───────────────────────────────────
# macOS 기본 bash 3.2 에서도 돌아가야 해서 배열 대신 공백 구분 문자열을 쓴다.
missing=""
for key in GOOGLE_CLIENT_ID GOOGLE_CLIENT_SECRET GEMINI_API_KEY; do
  grep -qE "^${key}=.+" .env.local || missing="$missing $key"
done

optional_missing=""
for key in MICROSOFT_CLIENT_ID MICROSOFT_CLIENT_SECRET; do
  grep -qE "^${key}=.+" .env.local || optional_missing="$optional_missing $key"
done

echo
if [ -n "$missing" ]; then
  warn ".env.local 에서 아직 비어 있는 필수 값:$missing"
  echo "  ${DIM}발급 절차는 docs/SETUP.md 의 5단계 참고${OFF}"
else
  ok "필수 환경변수가 모두 채워져 있습니다"
fi

if [ -n "$optional_missing" ]; then
  echo "  ${DIM}Outlook(선택) 미설정:$optional_missing — 비워두면 Outlook 버튼이 비활성 상태로 남습니다${OFF}"
fi

echo
echo "다음: ${GRN}npm run dev${OFF} 실행 후 http://localhost:3000"
