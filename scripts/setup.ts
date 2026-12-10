import { randomBytes } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";

function setup() {
  const mode = process.argv[2];
  if (mode && mode !== "development") throw new Error("不支持的配置模式。");
  const development = mode === "development";
  const root = process.cwd();
  const filename = development ? ".env.development.local" : ".env.local";
  const destination = path.join(root, filename);
  if (!existsSync(root)) throw new Error("项目根目录不存在。");
  if (existsSync(destination)) {
    console.log(`已有 ${filename}，保留原配置与密钥，不重置账号。`);
    return;
  }
  // Development credentials are supplied once and live only in an ignored local env file.
  // No username/password literal is embedded in the repository or shipped to the browser.
  const credentials = development ? z.object({
    LOCAL_ADMIN_EMAIL: z.email(),
    LOCAL_ADMIN_PASSWORD: z.string().min(6).max(128).regex(/^[A-Za-z0-9_-]+$/)
  }).parse(process.env) : null;
  const settings = [
    "APP_URL=http://127.0.0.1:3000",
    `DATABASE_PATH=${development ? "data/development/blog.sqlite" : "data/blog.sqlite"}`,
    `AUTH_SECRET=${randomBytes(48).toString("base64url")}`,
    ...(credentials ? [
      "LIMPID_LOCAL_DEVELOPMENT=1",
      `LOCAL_ADMIN_EMAIL=${credentials.LOCAL_ADMIN_EMAIL}`,
      `LOCAL_ADMIN_PASSWORD=${credentials.LOCAL_ADMIN_PASSWORD}`
    ] : []),
    ""
  ];
  writeFileSync(destination, settings.join("\n"), { encoding: "utf8", mode: 0o600, flag: "wx" });
  console.log(`已创建 ${filename}。密钥和凭证不显示、不进入 Git。`);
  console.log(development
    ? "下一步：npm run admin:dev；npm run build:local；npm run preview:local。"
    : "下一步：npm run db:migrate；npm run admin:init；npm run dev。");
}

try { setup(); }
catch (error) {
  console.error(error instanceof z.ZodError
    ? "请通过 LOCAL_ADMIN_EMAIL 和 LOCAL_ADMIN_PASSWORD 提供开发账密；密码限 6–128 个字母、数字、下划线或连字符。"
    : error instanceof Error ? error.message : "创建配置失败。");
  process.exitCode = 1;
}
