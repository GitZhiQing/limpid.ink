/// <reference types="vitest/globals" />
import { adminPlace } from "../src/lib/admin-place";
import { legacyMaintenance, movedSection } from "../src/lib/settings-sections";

describe("/admin 回到上次所在", () => {
  it("只接受后台里的地址，其余都回到文章", () => {
    expect(adminPlace(undefined)).toBe("/admin/posts");
    expect(adminPlace(encodeURIComponent("/admin/moments"))).toBe("/admin/moments");
    expect(adminPlace(encodeURIComponent("/admin/posts?status=draft&tag=tools"))).toBe("/admin/posts?status=draft&tag=tools");
    expect(adminPlace(encodeURIComponent("/admin/settings/maintenance"))).toBe("/admin/settings/maintenance");
    expect(adminPlace(encodeURIComponent("/admin/posts/0b7f3e2c-1a4a-4b9f-8e0c-2d4e6f8a1b00"))).toBe("/admin/posts/0b7f3e2c-1a4a-4b9f-8e0c-2d4e6f8a1b00");
    for (const bad of ["https://evil.example/admin/posts", "//evil.example", "/admin/login", "/admin", "/posts/x", "/admin/posts/../../etc", "/admin/posts?q=<script>", "%E0%A4%A"]) expect(adminPlace(bad)).toBe("/admin/posts");
  });
});

describe("设置旧地址", () => {
  it("保留站点和登录设备锚点，维护相关地址统一进入数据管理", () => {
    expect(movedSection("home")).toBe("/admin/settings/site#home");
    expect(movedSection("about")).toBe("/admin/settings/site#about");
    expect(movedSection("sessions")).toBe("/admin/settings/account#sessions");
    for (const key of ["maintenance", "backups", "checks", "audit"]) expect(movedSection(key)).toBe("/admin/settings/site#data");
    expect(movedSection("nonsense")).toBeNull();
    expect(movedSection("toString")).toBeNull();
    expect(legacyMaintenance("sessions")).toBe("/admin/settings/account#sessions");
    for (const tab of [undefined, "checks", "audit", "nonsense"]) expect(legacyMaintenance(tab)).toBe("/admin/settings/site#data");
  });
});
