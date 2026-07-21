import NextAuth from "next-auth";
import Google from "next-auth/providers/google";
import MicrosoftEntraID from "next-auth/providers/microsoft-entra-id";

const GMAIL_SCOPES = [
  "openid",
  "email",
  "profile",
  "https://www.googleapis.com/auth/gmail.readonly",
  "https://www.googleapis.com/auth/gmail.compose",
  "https://www.googleapis.com/auth/gmail.modify",
].join(" ");

const OUTLOOK_SCOPES = [
  "openid",
  "email",
  "profile",
  "offline_access",
  "https://graph.microsoft.com/Mail.Read",
  "https://graph.microsoft.com/Mail.ReadWrite",
  "https://graph.microsoft.com/Mail.Send",
  "https://graph.microsoft.com/User.Read",
].join(" ");

const MICROSOFT_TENANT = process.env.MICROSOFT_TENANT_ID ?? "common";

async function refreshGoogleAccessToken(refreshToken: string) {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: process.env.GOOGLE_CLIENT_ID!,
      client_secret: process.env.GOOGLE_CLIENT_SECRET!,
      grant_type: "refresh_token",
      refresh_token: refreshToken,
    }),
  });
  if (!res.ok) throw new Error("Google 토큰 갱신 실패");
  const data = (await res.json()) as { access_token: string; expires_in: number };
  return {
    accessToken: data.access_token,
    refreshToken: undefined as string | undefined,
    expiresAt: Math.floor(Date.now() / 1000) + data.expires_in,
  };
}

// Microsoft는 갱신할 때마다 새 refresh_token을 돌려줄 수 있다(Google은 안 그럼).
// 새 값이 오면 반드시 덮어써야 다음 갱신이 실패하지 않는다.
async function refreshMicrosoftAccessToken(refreshToken: string) {
  const res = await fetch(`https://login.microsoftonline.com/${MICROSOFT_TENANT}/oauth2/v2.0/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: process.env.MICROSOFT_CLIENT_ID!,
      client_secret: process.env.MICROSOFT_CLIENT_SECRET!,
      grant_type: "refresh_token",
      refresh_token: refreshToken,
      scope: OUTLOOK_SCOPES,
    }),
  });
  if (!res.ok) throw new Error("Microsoft 토큰 갱신 실패");
  const data = (await res.json()) as { access_token: string; refresh_token?: string; expires_in: number };
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiresAt: Math.floor(Date.now() / 1000) + data.expires_in,
  };
}

// Outlook 버튼은 Azure 앱 등록 크레덴셜을 아직 못 받아서 UI에서 비활성 상태로 꺼둔 상태다.
// MICROSOFT_CLIENT_ID/SECRET이 없을 때 MicrosoftEntraID()를 그대로 등록하면 undefined
// clientId/secret으로 provider가 구성되어 최악의 경우 다른 provider(Google) 초기화에도
// 영향을 줄 수 있으므로, 값이 실제로 있을 때만 배열에 넣는다.
const hasMicrosoftCredentials = Boolean(process.env.MICROSOFT_CLIENT_ID && process.env.MICROSOFT_CLIENT_SECRET);

export const { handlers, auth, signIn, signOut } = NextAuth({
  trustHost: true,
  providers: [
    Google({
      clientId: process.env.GOOGLE_CLIENT_ID,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET,
      authorization: {
        params: {
          access_type: "offline",
          prompt: "consent",
          scope: GMAIL_SCOPES,
        },
      },
    }),
    ...(hasMicrosoftCredentials
      ? [
          MicrosoftEntraID({
            clientId: process.env.MICROSOFT_CLIENT_ID,
            clientSecret: process.env.MICROSOFT_CLIENT_SECRET,
            issuer: `https://login.microsoftonline.com/${MICROSOFT_TENANT}/v2.0`,
            authorization: { params: { scope: OUTLOOK_SCOPES } },
          }),
        ]
      : []),
  ],
  callbacks: {
    async jwt({ token, account }) {
      if (account) {
        token.provider = account.provider as "google" | "microsoft-entra-id";
        token.accessToken = account.access_token;
        token.refreshToken = account.refresh_token;
        token.expiresAt = account.expires_at;
        return token;
      }
      if (typeof token.expiresAt === "number" && Date.now() < token.expiresAt * 1000 - 60_000) {
        return token;
      }
      if (typeof token.refreshToken !== "string") return token;
      try {
        const refreshed =
          token.provider === "microsoft-entra-id"
            ? await refreshMicrosoftAccessToken(token.refreshToken)
            : await refreshGoogleAccessToken(token.refreshToken);
        token.accessToken = refreshed.accessToken;
        token.expiresAt = refreshed.expiresAt;
        if (refreshed.refreshToken) token.refreshToken = refreshed.refreshToken;
      } catch {
        token.accessToken = undefined;
      }
      return token;
    },
    async session({ session, token }) {
      session.accessToken = token.accessToken as string | undefined;
      session.provider = token.provider as "google" | "microsoft-entra-id" | undefined;
      return session;
    },
  },
});
