/// <reference types="vitest/globals" />
import { adminPlace } from "../src/lib/admin-place";
import { isSettingsSection, legacySection, settingsSections } from "../src/lib/settings-sections";

describe("/admin 回到上次所在", () => {
  it("只接受后台里的地址，其余都回到文章", () => {
    expect(adminPlace(undefined)).toBe("/admin/posts");
    expect(adminPlace(encodeURIComponent("/admin/moments"))).toBe("/admin/moments");
    expect(adminPlace(encodeURIComponent("/admin/posts?status=draft&tag=tools"))).toBe("/admin/posts?status=draft&tag=tools");
    expect(adminPlace(encodeURIComponent("/admin/settings/backups"))).toBe("/admin/settings/backups");
    expect(adminPlace(encodeURIComponent("/admin/posts/0b7f3e2c-1a4a-4b9f-8e0c-2d4e6f8a1b00"))).toBe("/admin/posts/0b7f3e2c-1a4a-4b9f-8e0c-2d4e6f8a1b00");
    for (const bad of ["https://evil.example/admin/posts", "//evil.example", "/admin/login", "/admin", "/posts/x", "/admin/posts/../../etc", "/admin/posts?q=<script>", "%E0%A4%A"]) expect(adminPlace(bad)).toBe("/admin/posts");
  });
});

describe("设置的各节", () => {
  it("八节，旧地址对应到新的一节", () => {
    expect(settingsSections.map(section => section.key)).toEqual(["site", "home", "about", "account", "sessions", "backups", "checks", "audit"]);
    expect(isSettingsSection("backups")).toBe(true);
    expect(isSettingsSection("maintenance")).toBe(false);
    expect(legacySection("settings")).toBe("site");
    expect(legacySection("account")).toBe("account");
    expect(legacySection("maintenance")).toBe("backups");
    expect(legacySection("maintenance", "audit")).toBe("audit");
    expect(legacySection("maintenance", "sessions")).toBe("sessions");
    expect(legacySection("maintenance", "nonsense")).toBe("backups");
  });
});
