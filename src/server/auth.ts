import { betterAuth } from "better-auth";
import { randomUUID } from "node:crypto";
import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { eq } from "drizzle-orm";
import { readConfig, type AppConfig } from "./config";
import { getDatabase, type DatabaseContext } from "./db";
import { account, adminOwner, auditLog, session, user, verification } from "./db/schema";
import { AppError } from "./errors";

export function createAuthentication(context: DatabaseContext, config: AppConfig) {
  const storedOwner = context.db.select().from(adminOwner).get();
  if (storedOwner && storedOwner.developmentOnly !== config.localDevelopment) {
    throw new AppError(403, "ACCOUNT_ENVIRONMENT_MISMATCH", "开发账号与正式账号数据库不能混用。");
  }
  const auth = betterAuth({
    appName: "Limpid.Ink",
    baseURL: config.origin,
    basePath: "/api/auth",
    secret: config.secret,
    database: drizzleAdapter(context.db, {
      provider: "sqlite",
      schema: { user, session, account, verification }
    }),
    trustedOrigins: [config.origin],
    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
      minPasswordLength: config.localDevelopment ? 6 : 12,
      maxPasswordLength: 128,
      revokeSessionsOnPasswordReset: true
    },
    session: {
      expiresIn: 60 * 60 * 24 * 7,
      updateAge: 60 * 60 * 24,
      cookieCache: { enabled: false }
    },
    // Second layer behind the SQLite-persisted limiter in the auth route. The library default
    // (3 sign-ins per 10s, production only) is both too tight for normal retries and invisible in
    // development, so the sign-in rule mirrors the persisted policy: 10 per 60s in every mode.
    rateLimit: {
      enabled: true,
      window: 60,
      max: 100,
      customRules: { "/sign-in/email": { window: 60, max: 10 } }
    },
    advanced: {
      useSecureCookies: config.secureCookies,
      defaultCookieAttributes: { httpOnly: true, sameSite: "lax", secure: config.secureCookies },
      ipAddress: {
        // Do not trust client-supplied X-Forwarded-For. Behind a reverse proxy, set this to the
        // single header that proxy overwrites; until then every client shares one counter.
        ipAddressHeaders: config.trustProxy ? ["x-limpid-client-ip"] : []
      }
    },
    databaseHooks: {
      session: {
        create: {
          before: async incoming => {
            const owner = context.db.select().from(adminOwner).where(eq(adminOwner.userId, incoming.userId)).get();
            if (!owner || owner.developmentOnly !== config.localDevelopment) return false;
            return { data: incoming };
          },
          after: async incoming => {
            context.db.insert(auditLog).values({ id: randomUUID(), actorId: incoming.userId, action: "auth.login", resourceId: incoming.id, createdAt: new Date() }).run();
          }
        }
      }
    }
  });
  authenticationModes.set(auth, config.localDevelopment);
  return auth;
}

export type Authentication = ReturnType<typeof createAuthentication>;
// Next can reload a route module while retaining its process-wide auth instance.
// Keep the mode registry in the same scope, and replace any unregistered pre-reload instance.
const globalAuth = globalThis as typeof globalThis & {
  limpidAuth?: Authentication;
  limpidAuthenticationModes?: WeakMap<Authentication, boolean>;
};
const authenticationModes = globalAuth.limpidAuthenticationModes ??= new WeakMap<Authentication, boolean>();
export function getAuth() {
  if (!globalAuth.limpidAuth || !authenticationModes.has(globalAuth.limpidAuth)) {
    globalAuth.limpidAuth = createAuthentication(getDatabase(), readConfig());
  }
  return globalAuth.limpidAuth;
}

export async function requireAdmin(headers: Headers, auth = getAuth(), context = getDatabase()) {
  const current = await auth.api.getSession({ headers, query: { disableCookieCache: true } });
  if (!current) throw new AppError(401, "LOGIN_REQUIRED", "请先登录管理员账号。");
  const owner = context.db.select().from(adminOwner).where(eq(adminOwner.userId, current.user.id)).get();
  if (!owner) throw new AppError(403, "FORBIDDEN", "此账号没有博客管理权限。");
  if (owner.developmentOnly !== authenticationModes.get(auth)) {
    throw new AppError(403, "ACCOUNT_ENVIRONMENT_MISMATCH", "该账号不能在当前运行模式使用。");
  }
  return current;
}
