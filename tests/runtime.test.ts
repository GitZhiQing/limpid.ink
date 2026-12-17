/// <reference types="vitest/globals" />
import { readConfig } from "../src/server/config";

describe("服务端配置", () => {
  it("拒绝短密钥与非法站点地址", () => {
    expect(() => readConfig({ AUTH_SECRET: "short" })).toThrow();
    expect(() => readConfig({ AUTH_SECRET: "a".repeat(48), APP_URL: "https://example.test/path" })).toThrow();
  });
  it("本机开发模式只接受回环地址和独立开发数据库", () => {
    const values = { AUTH_SECRET: "a".repeat(48), APP_URL: "http://127.0.0.1:3000", DATABASE_PATH: "data/development/blog.sqlite", LIMPID_LOCAL_DEVELOPMENT: "1" };
    expect(readConfig(values).localDevelopment).toBe(true);
    expect(() => readConfig({ ...values, APP_URL: "https://public.example" })).toThrow("不能用于公网");
    expect(() => readConfig({ ...values, DATABASE_PATH: "data/blog.sqlite" })).toThrow("不能使用正式数据库");
    expect(() => readConfig({ ...values, LIMPID_LOCAL_DEVELOPMENT: "0" })).toThrow("正式模式不能连接开发账号数据库");
    expect(() => readConfig({ ...values, LIMPID_LOCAL_DEVELOPMENT: "true" })).toThrow();
  });
  it("IP 属地库默认自动下载，可显式关闭", () => {
    const base = { AUTH_SECRET: "a".repeat(48), APP_URL: "http://127.0.0.1:3000" };
    expect(readConfig(base).autoIpDatabase).toBe(true);
    expect(readConfig({ ...base, LIMPID_AUTO_IP_DATABASE: "0" }).autoIpDatabase).toBe(false);
    expect(() => readConfig({ ...base, LIMPID_AUTO_IP_DATABASE: "yes" })).toThrow();
  });
});
