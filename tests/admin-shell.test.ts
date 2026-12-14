/// <reference types="vitest/globals" />
import { adminPlace } from "../src/lib/admin-place";
import { isSettingsSection, legacySection, movedSection, settingsHref, settingsSections } from "../src/lib/settings-sections";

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

describe("设置的各页", () => {
  it("三页，旧地址对应到新页里的那一节", () => {
    expect(settingsSections.map(section => section.key)).toEqual(["site", "account", "maintenance"]);
    expect(isSettingsSection("maintenance")).toBe(true);
    expect(isSettingsSection("backups")).toBe(false);
    // The sections that used to be pages lead to their part of the page that holds them now.
    const moved = (key: string) => { const place = movedSection(key); return place && settingsHref(place); };
    expect(moved("home")).toBe("/admin/settings/site#home");
    expect(moved("about")).toBe("/admin/settings/site#about");
    expect(moved("sessions")).toBe("/admin/settings/account#sessions");
    expect(moved("backups")).toBe("/admin/settings/maintenance");
    expect(moved("checks")).toBe("/admin/settings/maintenance#checks");
    expect(moved("audit")).toBe("/admin/settings/maintenance#audit");
    expect(moved("nonsense")).toBeNull();
    expect(moved("toString")).toBeNull();
    // The query comes before the anchor.
    expect(settingsHref({ section: "maintenance", part: "audit" }, "item=x")).toBe("/admin/settings/maintenance?item=x#audit");
    expect(settingsHref(legacySection("settings"))).toBe("/admin/settings/site");
    expect(settingsHref(legacySection("account"))).toBe("/admin/settings/account");
    expect(settingsHref(legacySection("maintenance"))).toBe("/admin/settings/maintenance");
    expect(settingsHref(legacySection("maintenance", "audit"))).toBe("/admin/settings/maintenance#audit");
    expect(settingsHref(legacySection("maintenance", "sessions"))).toBe("/admin/settings/account#sessions");
    expect(settingsHref(legacySection("maintenance", "nonsense"))).toBe("/admin/settings/maintenance");
  });
});
