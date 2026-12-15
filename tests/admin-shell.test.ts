/// <reference types="vitest/globals" />
import { adminPlace } from "../src/lib/admin-place";
import { dateTimeInput, fullDateTime, fullDay, localDay, parseDateTimeInput, shortDate } from "../src/lib/date-format";
import { legacyMaintenance, movedSection } from "../src/lib/settings-sections";

describe("站点日期", () => {
  it("阅读、编辑和统计都以北京时间零点为分界", () => {
    const before = "2026-12-31T15:59:59Z", midnight = new Date("2026-12-31T16:00:00Z");
    expect(fullDay(before)).toBe("2026.12.31");
    expect(fullDateTime(midnight)).toBe("2027.01.01 00:00");
    expect(localDay(midnight)).toBe("2027-01-01");
    expect(dateTimeInput(midnight)).toBe("2027-01-01T00:00");
    expect(dateTimeInput(null)).toBe("");
    expect(parseDateTimeInput(dateTimeInput(midnight))).toBe(midnight.toISOString());
    expect(parseDateTimeInput("2026-12-31T23:59:59")).toBe("2026-12-31T15:59:59.000Z");
    expect(parseDateTimeInput("")).toBeNull();
    expect(parseDateTimeInput("not-a-date")).toBeNull();
    expect(shortDate(before, midnight)).toBe("2026.12.31");
    expect(shortDate(midnight, midnight)).toBe("00:00");
    expect(shortDate(midnight, new Date("2027-01-02T02:00:00Z"))).toBe("01.01");
  });
});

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
    expect(movedSection("about")).toBe("/admin/posts/about");
    expect(movedSection("sessions")).toBe("/admin/settings/account#sessions");
    for (const key of ["maintenance", "backups", "checks", "audit"]) expect(movedSection(key)).toBe("/admin/settings/site#data");
    expect(movedSection("nonsense")).toBeNull();
    expect(movedSection("toString")).toBeNull();
    expect(legacyMaintenance("sessions")).toBe("/admin/settings/account#sessions");
    for (const tab of [undefined, "checks", "audit", "nonsense"]) expect(legacyMaintenance(tab)).toBe("/admin/settings/site#data");
  });
});
