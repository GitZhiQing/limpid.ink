/// <reference types="vitest/globals" />
import { randomBytes } from "node:crypto";
import robots from "../src/app/robots";
import { readConfig } from "../src/server/config";
import { publicRobots } from "../src/server/public-robots";

const base = { APP_URL: "https://blog.example.test", AUTH_SECRET: randomBytes(48).toString("base64url"), DATABASE_PATH: "data/indexing-test.sqlite" };
function environment(values: Record<string, string>) { for (const [key, value] of Object.entries({ ...base, ...values })) vi.stubEnv(key, value); }
afterEach(() => vi.unstubAllEnvs());

describe("搜索引擎收录开关 LIMPID_ALLOW_INDEXING", () => {
  it("默认允许收录：robots.txt 只挡后台并列出站点地图，公开页不加 noindex", () => {
    environment({});
    expect(readConfig().allowIndexing).toBe(true);
    expect(robots()).toEqual({ rules: [{ userAgent: "*", allow: "/", disallow: ["/admin", "/api/admin", "/api/auth", "/media"] }], sitemap: "https://blog.example.test/sitemap.xml" });
    expect(publicRobots()).toBeUndefined();
    expect(publicRobots({ index: false, follow: true })).toEqual({ index: false, follow: true });
  });
  it("设为 0 时 robots.txt 全站禁止抓取且不列站点地图，所有公开页一律 noindex", () => {
    environment({ LIMPID_ALLOW_INDEXING: "0" });
    expect(robots()).toEqual({ rules: [{ userAgent: "*", disallow: "/" }] });
    expect(publicRobots()).toEqual({ index: false, follow: false });
    // A page's own rule (the filtered archive) cannot re-open indexing.
    expect(publicRobots({ index: true, follow: true })).toEqual({ index: false, follow: false });
  });
  it("只接受 0 或 1，写错时启动即报错而不是悄悄允许", () => {
    expect(() => readConfig({ ...base, LIMPID_ALLOW_INDEXING: "false" })).toThrow();
  });
});
