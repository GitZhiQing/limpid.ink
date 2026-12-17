import path from "node:path";
import { readFileSync, lstatSync } from "node:fs";
import { z } from "zod";

const schema = z.object({
  APP_URL: z.url().default("http://127.0.0.1:3000"),
  DATABASE_PATH: z.string().min(1).default("data/blog.sqlite"),
  AUTH_SECRET: z.string().min(32).max(256),
  TRUST_PROXY: z.enum(["0", "1"]).default("0"),
  PROXY_SECRET: z.string().min(32).max(256).optional(),
  LIMPID_LOCAL_DEVELOPMENT: z.enum(["0", "1"]).default("0"),
  // 0 keeps search engines out: robots.txt disallows everything and public pages say noindex.
  LIMPID_ALLOW_INDEXING: z.enum(["0", "1"]).default("1"),
  LIMPID_AUTO_IP_DATABASE: z.enum(["0", "1"]).default("1"),
  MEDIA_QUOTA_BYTES: z.coerce.number().int().positive().max(100 * 1024 ** 3).default(2 * 1024 ** 3),
  BACKUP_ROOT: z.string().min(1).default("data/backups"),
  RESTORE_ROOT: z.string().min(1).optional()
});

export function readConfig(environment: Record<string, string | undefined> = process.env) {
  function fileSecret(key: string) {
    const filename = environment[`${key}_FILE`]; if (!filename) return environment[key];
    try { const info = lstatSync(filename); if (!info.isFile() || info.isSymbolicLink() || info.size > 4096) throw new Error(); return readFileSync(filename, "utf8").trim(); }
    catch { throw new Error("无法安全读取所需密钥文件；请检查挂载与运行用户权限。"); }
  }
  const parsed = schema.safeParse({ ...environment, AUTH_SECRET: fileSecret("AUTH_SECRET"), PROXY_SECRET: fileSecret("PROXY_SECRET") });
  if (!parsed.success) {
    throw new Error("服务端配置不完整。请先运行 npm run setup，并配置有效的 APP_URL、DATABASE_PATH 和 AUTH_SECRET。");
  }
  const url = new URL(parsed.data.APP_URL);
  if (!(["http:", "https:"].includes(url.protocol)) || url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    throw new Error("APP_URL 必须是没有路径和凭证的 HTTP(S) 站点地址。");
  }
  if (environment.NODE_ENV === "production" && url.protocol !== "https:" && !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) {
    throw new Error("公开生产环境的 APP_URL 必须使用 HTTPS。");
  }
  const trustProxy = parsed.data.TRUST_PROXY === "1";
  if (trustProxy && !parsed.data.PROXY_SECRET) throw new Error("可信代理模式需要独立 PROXY_SECRET 或 PROXY_SECRET_FILE，不能盲信转发头。");
  if (trustProxy && url.protocol !== "https:") throw new Error("网关代理模式下 APP_URL 必须是前置代理提供的 HTTPS 地址，否则会下发不安全的会话 Cookie。");
  const localDevelopment = parsed.data.LIMPID_LOCAL_DEVELOPMENT === "1";
  const databasePath = path.resolve(parsed.data.DATABASE_PATH);
  const developmentRoot = path.resolve("data/development");
  const relative = path.relative(developmentRoot, databasePath);
  const isDevelopmentDatabase = relative !== "" && !relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative);
  if (localDevelopment) {
    if (!["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) {
      throw new Error("本机开发账号仅允许回环地址，不能用于公网 APP_URL。");
    }
    if (!isDevelopmentDatabase) {
      throw new Error("本机开发模式必须使用 data/development/ 内的独立数据库，不能使用正式数据库。");
    }
  } else if (isDevelopmentDatabase) {
    throw new Error("正式模式不能连接开发账号数据库，请使用独立的正式数据库。");
  }
  return {
    origin: url.origin,
    databasePath,
    secret: parsed.data.AUTH_SECRET,
    secureCookies: url.protocol === "https:",
    localDevelopment,
    trustProxy,
    proxySecret: parsed.data.PROXY_SECRET,
    allowIndexing: parsed.data.LIMPID_ALLOW_INDEXING === "1",
    autoIpDatabase: parsed.data.LIMPID_AUTO_IP_DATABASE === "1",
    mediaQuotaBytes: parsed.data.MEDIA_QUOTA_BYTES,
    backupRoot: path.resolve(parsed.data.BACKUP_ROOT),
    restoreRoot: path.resolve(parsed.data.RESTORE_ROOT ?? (localDevelopment ? "data/development/restore-checks" : "data/restore-checks"))
  };
}

export type AppConfig = ReturnType<typeof readConfig>;
