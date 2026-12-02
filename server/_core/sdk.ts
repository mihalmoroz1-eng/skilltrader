import { AXIOS_TIMEOUT_MS, COOKIE_NAME, ONE_YEAR_MS, ADMIN_SESSION_TTL_MS, decodeOAuthState } from "@shared/const";
import { createHash, randomUUID } from "node:crypto";
import { ForbiddenError } from "@shared/_core/errors";
import axios, { type AxiosInstance } from "axios";
import { parse as parseCookieHeader } from "cookie";
import type { Request } from "express";
import { SignJWT, jwtVerify } from "jose";
import type { User } from "../../drizzle/schema";
import { adminSessionStoreForEnvironment, type AdminSessionStore } from "../adminSessions";
import { ENV } from "./env";
import type {
  ExchangeTokenRequest,
  ExchangeTokenResponse,
  GetUserInfoResponse,
  GetUserInfoWithJwtRequest,
  GetUserInfoWithJwtResponse,
} from "./types/manusTypes";
// Utility function
const isNonEmptyString = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0;

export type SessionPayload = {
  openId: string;
  appId: string;
  name: string;
  email?: string;
  role?: "admin";
  jti?: string;
};

const EXCHANGE_TOKEN_PATH = `/webdev.v1.WebDevAuthPublicService/ExchangeToken`;
const GET_USER_INFO_PATH = `/webdev.v1.WebDevAuthPublicService/GetUserInfo`;
const GET_USER_INFO_WITH_JWT_PATH = `/webdev.v1.WebDevAuthPublicService/GetUserInfoWithJwt`;

class OAuthService {
  constructor(private client: ReturnType<typeof axios.create>) {
    console.log("[OAuth] Initialized with baseURL:", ENV.oAuthServerUrl);
    if (!ENV.oAuthServerUrl) {
      console.error(
        "[OAuth] ERROR: MANUS_OAUTH_API_URL is not configured! Set MANUS_OAUTH_API_URL environment variable."
      );
    }
  }

  private decodeState(state: string): string {
    return decodeOAuthState(state).redirectUri;
  }

  async getTokenByCode(
    code: string,
    state: string
  ): Promise<ExchangeTokenResponse> {
    const payload: ExchangeTokenRequest = {
      clientId: ENV.appId,
      grantType: "authorization_code",
      code,
      redirectUri: this.decodeState(state),
    };

    const { data } = await this.client.post<ExchangeTokenResponse>(
      EXCHANGE_TOKEN_PATH,
      payload
    );

    return data;
  }

  async getUserInfoByToken(
    token: ExchangeTokenResponse
  ): Promise<GetUserInfoResponse> {
    const { data } = await this.client.post<GetUserInfoResponse>(
      GET_USER_INFO_PATH,
      {
        accessToken: token.accessToken,
      }
    );

    return data;
  }
}

const createOAuthHttpClient = (): AxiosInstance =>
  axios.create({
    baseURL: ENV.oAuthServerUrl,
    timeout: AXIOS_TIMEOUT_MS,
  });

/**
 * Delegates to the environment-appropriate store on every call: the
 * database-backed store when `DATABASE_URL` is configured, otherwise the
 * demo build's in-memory store.
 */
const defaultAdminSessionStore: AdminSessionStore = {
  create: (session) => adminSessionStoreForEnvironment().create(session),
  isActive: (id, now) => adminSessionStoreForEnvironment().isActive(id, now),
  revoke: (id, now) => adminSessionStoreForEnvironment().revoke(id, now),
};

export class SDKServer {
  private readonly client: AxiosInstance;
  private readonly oauthService: OAuthService;

  constructor(
    client: AxiosInstance = createOAuthHttpClient(),
    private readonly adminSessionStore: AdminSessionStore = defaultAdminSessionStore,
  ) {
    this.client = client;
    this.oauthService = new OAuthService(this.client);
  }

  private deriveLoginMethod(
    platforms: unknown,
    fallback: string | null | undefined
  ): string | null {
    if (fallback && fallback.length > 0) return fallback;
    if (!Array.isArray(platforms) || platforms.length === 0) return null;
    const set = new Set<string>(
      platforms.filter((p): p is string => typeof p === "string")
    );
    if (set.has("REGISTERED_PLATFORM_EMAIL")) return "email";
    if (set.has("REGISTERED_PLATFORM_GOOGLE")) return "google";
    if (set.has("REGISTERED_PLATFORM_APPLE")) return "apple";
    if (
      set.has("REGISTERED_PLATFORM_MICROSOFT") ||
      set.has("REGISTERED_PLATFORM_AZURE")
    )
      return "microsoft";
    if (set.has("REGISTERED_PLATFORM_GITHUB")) return "github";
    const first = Array.from(set)[0];
    return first ? first.toLowerCase() : null;
  }

  /**
   * Exchange OAuth authorization code for access token
   * @example
   * const tokenResponse = await sdk.exchangeCodeForToken(code, state);
   */
  async exchangeCodeForToken(
    code: string,
    state: string
  ): Promise<ExchangeTokenResponse> {
    return this.oauthService.getTokenByCode(code, state);
  }

  /**
   * Get user information using access token
   * @example
   * const userInfo = await sdk.getUserInfo(tokenResponse.accessToken);
   */
  async getUserInfo(accessToken: string): Promise<GetUserInfoResponse> {
    const data = await this.oauthService.getUserInfoByToken({
      accessToken,
    } as ExchangeTokenResponse);
    const profile = data as GetUserInfoResponse & {
      platforms?: unknown;
      platform?: string | null;
    };
    const loginMethod = this.deriveLoginMethod(
      profile.platforms,
      profile.platform ?? data.platform ?? null
    );
    return {
      ...profile,
      platform: loginMethod,
      loginMethod,
    } as GetUserInfoResponse;
  }

  private parseCookies(cookieHeader: string | undefined) {
    if (!cookieHeader) {
      return new Map<string, string>();
    }

    const parsed = parseCookieHeader(cookieHeader);
    return new Map(Object.entries(parsed));
  }

  private getSessionSecret() {
    const secret = ENV.cookieSecret;
    if (!secret || secret.length < 32) throw new Error("Session signing secret must contain at least 32 characters");
    return new TextEncoder().encode(secret);
  }

  private getAdminSessionSecret() {
    const secret = ENV.adminSessionSecret;
    if (!secret || secret.length < 32) throw new Error("AUTH_SESSION_SECRET must contain at least 32 characters");
    return new TextEncoder().encode(secret);
  }

  /**
   * Create a session token for a Manus user openId
   * @example
   * const sessionToken = await sdk.createSessionToken(userInfo.openId);
   */
  async createSessionToken(
    openId: string,
    options: { expiresInMs?: number; name?: string } = {}
  ): Promise<string> {
    return this.signSession(
      {
        openId,
        appId: ENV.appId,
        name: options.name || "",
      },
      options
    );
  }

  async createAdminSessionToken(
    email: string,
    options: { mfaVerified?: boolean } = {},
  ): Promise<string> {
    const normalizedEmail = email.trim().toLowerCase();
    const openId = `admin_${createHash("sha256").update(normalizedEmail).digest("hex").slice(0, 48)}`;
    const now = Date.now();
    const jti = randomUUID();
    const expiresAt = Math.floor((now + ADMIN_SESSION_TTL_MS) / 1000);
    const token = await this.signSessionWithSecret(
      { openId, appId: ENV.appId, name: "Administrator", email: normalizedEmail, role: "admin", jti },
      { expiresInMs: ADMIN_SESSION_TTL_MS },
      this.getAdminSessionSecret(),
    );
    // Persist before returning the token. If storage is unavailable, login fails
    // closed and no usable session is issued.
    await this.adminSessionStore.create({
      id: jti,
      email: normalizedEmail,
      expiresAt,
      createdAt: Math.floor(now / 1000),
      mfaVerified: options.mfaVerified === true,
    });
    return token;
  }

  async revokeAdminSessionFromRequest(req: Request): Promise<boolean> {
    const token = this.parseCookies(req.headers.cookie).get(COOKIE_NAME);
    if (!token) return false;

    let payload: Record<string, unknown>;
    try {
      const verified = await jwtVerify(token, this.getAdminSessionSecret(), {
        algorithms: ["HS256"],
      });
      payload = verified.payload as Record<string, unknown>;
    } catch {
      return false;
    }

    const jti = payload.jti;
    const email = payload.email;
    if (
      payload.role !== "admin" ||
      !isNonEmptyString(jti) ||
      !isNonEmptyString(email) ||
      email.trim().toLowerCase() !== ENV.adminEmail.trim().toLowerCase() ||
      !isNonEmptyString(payload.openId) ||
      !payload.openId.startsWith("admin_") ||
      payload.appId !== ENV.appId
    ) {
      return false;
    }

    // Storage errors intentionally propagate so logout cannot claim that a
    // server-side revocation succeeded when it did not.
    await this.adminSessionStore.revoke(jti, Math.floor(Date.now() / 1000));
    return true;
  }

  async signSession(
    payload: SessionPayload,
    options: { expiresInMs?: number } = {}
  ): Promise<string> {
    return this.signSessionWithSecret(payload, options, this.getSessionSecret());
  }

  private async signSessionWithSecret(
    payload: SessionPayload,
    options: { expiresInMs?: number },
    secretKey: Uint8Array,
  ): Promise<string> {
    const issuedAt = Date.now();
    const issuedAtSeconds = Math.floor(issuedAt / 1000);
    const expiresInMs = options.expiresInMs ?? ONE_YEAR_MS;
    const expirationSeconds = Math.floor((issuedAt + expiresInMs) / 1000);

    return new SignJWT({
      openId: payload.openId,
      appId: payload.appId,
      name: payload.name,
      ...(payload.email ? { email: payload.email } : {}),
      ...(payload.role ? { role: payload.role } : {}),
    })
      .setProtectedHeader({ alg: "HS256", typ: "JWT" })
      .setJti(payload.jti ?? randomUUID())
      .setIssuedAt(issuedAtSeconds)
      .setExpirationTime(expirationSeconds)
      .sign(secretKey);
  }

  async verifySession(
    cookieValue: string | undefined | null,
    options: { allowLegacySecret?: boolean } = {},
  ): Promise<SessionPayload | null> {
    if (!cookieValue) return null;

    const candidates: Array<{ secret: string; kind: "admin" | "legacy" }> = [];
    if (ENV.adminSessionSecret.length >= 32) {
      candidates.push({ secret: ENV.adminSessionSecret, kind: "admin" });
    }
    if (
      options.allowLegacySecret &&
      ENV.legacySessionSecret.length >= 32 &&
      ENV.legacySessionSecret !== ENV.adminSessionSecret
    ) {
      candidates.push({ secret: ENV.legacySessionSecret, kind: "legacy" });
    }

    for (const candidate of candidates) {
      try {
        const { payload } = await jwtVerify(cookieValue, new TextEncoder().encode(candidate.secret), {
          algorithms: ["HS256"],
        });
        const { openId, appId, name, email, role, iat, exp, jti } = payload as Record<string, unknown>;

        if (
          !isNonEmptyString(openId) ||
          !isNonEmptyString(appId) ||
          appId !== ENV.appId ||
          typeof name !== "string"
        ) {
          return null;
        }
        if (role !== undefined && role !== "admin") return null;
        if (email !== undefined && typeof email !== "string") return null;

        if (role === "admin") {
          // Administrator privileges can only be authenticated by the dedicated
          // application secret and a fresh, explicitly issued short-lived token.
          if (
            candidate.kind !== "admin" ||
            !openId.startsWith("admin_") ||
            !isNonEmptyString(email) ||
            !isNonEmptyString(jti) ||
            !Number.isSafeInteger(iat) ||
            !Number.isSafeInteger(exp) ||
            (exp as number) <= (iat as number) ||
            ((exp as number) - (iat as number)) * 1000 > ADMIN_SESSION_TTL_MS
          ) {
            return null;
          }
          // Database lookup on every admin request makes logout revocation
          // effective across server instances. Any storage error fails closed.
          if (!(await this.adminSessionStore.isActive(jti as string, Math.floor(Date.now() / 1000)))) {
            return null;
          }
        }

        return {
          openId,
          appId,
          name,
          ...(typeof email === "string" ? { email } : {}),
          ...(role === "admin" ? { role } : {}),
        };
      } catch {
        // Try the explicitly permitted next key. Secrets and JWT contents are
        // never written to logs.
      }
    }

    return null;
  }

  async getUserInfoWithJwt(
    jwtToken: string
  ): Promise<GetUserInfoWithJwtResponse> {
    const payload: GetUserInfoWithJwtRequest = {
      jwtToken,
      projectId: ENV.appId,
    };

    const { data } = await this.client.post<GetUserInfoWithJwtResponse>(
      GET_USER_INFO_WITH_JWT_PATH,
      payload
    );

    const profile = data as GetUserInfoWithJwtResponse & {
      platforms?: unknown;
      platform?: string | null;
    };
    const loginMethod = this.deriveLoginMethod(
      profile.platforms,
      profile.platform ?? data.platform ?? null
    );
    return {
      ...profile,
      platform: loginMethod,
      loginMethod,
    } as GetUserInfoWithJwtResponse;
  }

  async authenticateRequest(req: Request): Promise<AuthenticatedUser> {
    const cookies = this.parseCookies(req.headers.cookie);
    let sessionToken = cookies.get(COOKIE_NAME);

    const isScheduledCallback = req.path.startsWith("/api/scheduled/");

    // Legacy platform tickets are accepted only on the dedicated scheduler
    // path. They can never authenticate an administrator or a normal API call.
    if (isScheduledCallback && !sessionToken) {
      const ticket = cookies.get("app_session_id");
      const identity = await this.verifySession(ticket, { allowLegacySecret: true });
      if (identity?.openId.startsWith(CRON_OPEN_ID_PREFIX)) sessionToken = ticket;
    }

    const session = await this.verifySession(sessionToken, {
      allowLegacySecret: isScheduledCallback,
    });
    if (!session) {
      throw ForbiddenError("Invalid session cookie");
    }

    if (session.openId.startsWith(CRON_OPEN_ID_PREFIX)) {
      if (!req.path.startsWith("/api/scheduled/")) {
        throw ForbiddenError("Scheduled session cannot access application routes");
      }
      const userInfo = await this.getUserInfoWithJwt(sessionToken ?? "");
      const taskUid = userInfo.taskUid ?? null;
      if (!taskUid) {
        throw ForbiddenError("Cron session missing task_uid");
      }
      return buildCronUser(userInfo);
    }

    const configuredAdminEmail = ENV.adminEmail.trim().toLowerCase();
    if (
      session.role !== "admin" ||
      !configuredAdminEmail ||
      session.email?.trim().toLowerCase() !== configuredAdminEmail
    ) {
      throw ForbiddenError("Administrator session required");
    }

    return buildSessionUser(session, new Date());
  }
}

const CRON_OPEN_ID_PREFIX = "cron_";

/** Result of `sdk.authenticateRequest`. Cron callbacks set `isCron=true` and `taskUid`; see `the Webdev skill references/scheduled-work.md`. */
export type AuthenticatedUser = User & {
  taskUid?: string;
  isCron?: boolean;
};

function buildCronUser(
  userInfo: GetUserInfoWithJwtResponse
): AuthenticatedUser {
  const now = new Date();
  return {
    id: -1,
    openId: userInfo.openId,
    name: userInfo.name || "Manus Scheduled Task",
    email: null,
    loginMethod: null,
    role: "user",
    createdAt: now,
    updatedAt: now,
    lastSignedIn: now,
    taskUid: userInfo.taskUid ?? undefined,
    isCron: true,
  } as AuthenticatedUser;
}

function buildSessionUser(
  session: SessionPayload,
  now: Date,
): AuthenticatedUser {
  return {
    id: -1,
    openId: session.openId,
    name: session.name || "Пользователь Skill Trader",
    email: session.email ?? null,
    loginMethod: "email",
    role: session.role === "admin" || (ENV.ownerOpenId && session.openId === ENV.ownerOpenId) ? "admin" : "user",
    createdAt: now,
    updatedAt: now,
    lastSignedIn: now,
  } as AuthenticatedUser;
}

export const sdk = new SDKServer();
