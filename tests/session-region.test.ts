/// <reference types="vitest/globals" />
import { writeFileSync } from "node:fs";
import path from "node:path";
import type { SessionList } from "../src/lib/maintenance";
import { readCityDatabase, regionLabel, withSessionRegions } from "../src/server/session-region";
import { scratch } from "./support/scratch";

const china = (province: string, city: string) => ({
  country: { iso_code: "CN" }, subdivisions: [{ names: { en: province } }], city: { names: { en: city } }
});
function list(...addresses: (string | null)[]): SessionList {
  return { currentId: "0", total: addresses.length, items: addresses.map((ipAddress, i) => ({
    id: String(i), current: i === 0, expired: false, createdAt: "", updatedAt: "", expiresAt: "", userAgent: null, ipAddress
  })) };
}

it("省市按拼音匹配中文，处理同音、直辖市和缺少省份的记录", () => {
  expect(regionLabel(china("Sichuan", "Chengdu"))).toBe("四川 · 成都");
  expect(regionLabel(china("Jiangsu", "Suzhou"))).toBe("江苏 · 苏州");
  expect(regionLabel(china("Anhui", "Suzhou"))).toBe("安徽 · 宿州");
  expect(regionLabel(china("Shaanxi", "Xi'an"))).toBe("陕西 · 西安");
  expect(regionLabel(china("Shanghai", "Shanghai"))).toBe("上海");
  expect(regionLabel(china("Sichuan", ""))).toBe("四川");
  expect(regionLabel(china("", "Chengdu"))).toBe("成都");
  expect(regionLabel(china("", "Suzhou"))).toBe("中国");
});

it("优先中文名，属地不含经纬度或运营商，未知记录不补造地名", () => {
  expect(regionLabel({ country: { iso_code: "JP", names: { "zh-CN": "日本", en: "Japan" } }, city: { names: { "zh-CN": "东京", en: "Tokyo" } } })).toBe("日本 · 东京");
  expect(regionLabel({ country: { iso_code: "HK" } })).toBe("中国香港");
  expect(regionLabel({ country: { iso_code: "MO" } })).toBe("中国澳门");
  expect(regionLabel({ country: { iso_code: "TW" } })).toBe("中国台湾");
  expect(regionLabel({ country: { iso_code: "ZZ" } })).toBeNull();
  expect(regionLabel(null)).toBeNull();
});

it("仅本机、内网、保留地址或空地址时，不加载公网数据文件", async () => {
  const load = vi.fn(async () => null);
  const result = await withSessionRegions(list("127.0.0.1", "::1", "::ffff:127.0.0.1", "10.0.0.3", "192.168.1.2", "fd00::1", "fe80::1", "2001:db8::1", "not-an-ip", null), load);
  expect(load).not.toHaveBeenCalled();
  expect(result.items.map(x => x.ipRegion?.label ?? null)).toEqual(["本机", "本机", "本机", "局域网", "局域网", "局域网", "局域网", null, null, null]);
});

it("同一批相同地址只查一次，兼容 IPv6，单条解码失败不影响后续设备", async () => {
  const lookup = vi.fn((ip: string) => {
    if (ip === "1.1.1.1") throw new Error("bad record");
    return china("Sichuan", "Chengdu");
  });
  const load = vi.fn(async () => lookup);
  const input = list("1.1.1.1", "::ffff:8.8.8.8", "::ffff:8.8.8.8", "2001:4860:4860::8888");
  const result = await withSessionRegions(input, load);
  expect(load).toHaveBeenCalledOnce();
  expect(lookup).toHaveBeenCalledTimes(3);
  expect(lookup).toHaveBeenCalledWith("8.8.8.8");
  expect(result.items[0].ipRegion).toBeNull();
  expect(result.items[1]).toMatchObject({ ipAddress: "::ffff:8.8.8.8", ipRegion: { label: "四川 · 成都", source: "dbip" } });
  expect(result.items[3].ipRegion?.label).toBe("四川 · 成都");
  expect(input.items[1].ipRegion).toBeUndefined();
});

it("缺少或损坏的可选库不影响读取原 IP", async () => {
  const file = path.join(scratch("session-region"), "dbip-city-lite.mmdb");
  const load = () => readCityDatabase(file);
  expect(await load()).toBeNull();
  writeFileSync(file, Buffer.alloc(4096));
  const devices = await withSessionRegions(list("8.8.8.8", "127.0.0.1"), load);
  expect(devices.items[0]).toMatchObject({ ipAddress: "8.8.8.8", ipRegion: null, current: true });
  expect(devices.items[1].ipRegion?.label).toBe("本机");
});
