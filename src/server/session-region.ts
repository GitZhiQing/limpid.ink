import { readFile, stat } from "node:fs/promises";
import { isIP } from "node:net";
import path from "node:path";
import ipaddr from "ipaddr.js";
import { Reader, type CityResponse } from "mmdb-lib";
import cities from "@province-city-china/city";
import provinces from "@province-city-china/province";
import { pinyin } from "pinyin-pro";
import type { SessionList, SessionRegion } from "@/lib/maintenance";

type Place = { names?: { "zh-CN"?: string; en?: string } };
type City = { country?: Place & { iso_code?: string }; subdivisions?: Place[]; city?: Place };
type Lookup = (ip: string) => City | null;

const special = new Map([["HK", "中国香港"], ["MO", "中国澳门"], ["TW", "中国台湾"]]);
const shortName = (text: string) => text.replace(/(?:壮族自治区|回族自治区|维吾尔自治区|自治区|特别行政区|省|市)$/, "");
const roman = (name: string) => pinyin(name, { toneType: "none", separator: "", v: true });
const key = (name: string) => name.toLowerCase().replace(/\s+(?:province|city|sheng|shi)$/, "").replace(/[\s'’.-]/g, "");

// Lite often provides only English names below country level. Match a city within its
// province: e.g. Suzhou in Jiangsu and Suzhou in Anhui have different Chinese names.
function buildNames() {
  const regions = new Map<string, string>();
  const byProvince = new Map<string, string>();
  const names = new Map<string, string>();
  const unique = new Map<string, string | null>();
  for (const row of provinces) {
    const name = shortName(row.name);
    byProvince.set(row.province, name);
    regions.set(name, name);
    regions.set(name === "陕西" ? "shaanxi" : roman(name), name);
  }
  regions.set("innermongolia", "内蒙古");
  regions.set("neimongol", "内蒙古");
  regions.set("tibet", "西藏");
  for (const row of cities) {
    const name = shortName(row.name), spelling = roman(name);
    names.set(`${byProvince.get(row.province)}/${spelling}`, name);
    unique.set(spelling, unique.has(spelling) ? null : name);
  }
  return { regions, names, unique };
}
let chineseNames: ReturnType<typeof buildNames> | undefined;

const localized = (place?: Place) => place?.names?.["zh-CN"]?.trim() || place?.names?.en?.trim() || "";
export function regionLabel(record: City | null): string | null {
  const code = record?.country?.iso_code;
  if (!code || code === "ZZ") return null;
  if (special.has(code)) return special.get(code)!;
  const city = localized(record?.city);
  const area = localized(record?.subdivisions?.[0]);
  if (code === "CN") {
    const { regions, names, unique } = chineseNames ??= buildNames();
    const province = regions.get(key(shortName(area)));
    if (province && ["北京", "天津", "上海", "重庆"].includes(province)) return province;
    if (province === "香港" || province === "澳门" || province === "台湾") return `中国${province}`;
    const label = record?.city?.names?.["zh-CN"]?.trim() || (area ? names.get(`${province}/${key(city)}`) : unique.get(key(city)));
    return [province, label && shortName(label)].filter(Boolean).join(" · ") || "中国";
  }
  const country = localized(record?.country);
  const place = city || area;
  if (country && place === record?.country?.names?.en) return country;
  return [...new Set([country, place].filter(Boolean))].join(" · ") || null;
}

// This file is optional, outside public/ and independent of both the SQLite file and logins.
export async function readCityDatabase(filename: string): Promise<Lookup | null> {
  try {
    const info = await stat(filename);
    if (!info.isFile() || info.size < 1024 || info.size > 192 * 1024 * 1024) return null;
    const reader = new Reader<CityResponse>(await readFile(filename));
    if (reader.metadata.databaseType !== "DBIP-City-Lite") return null;
    return ip => reader.get(ip);
  } catch { return null; }
}

// Share one asynchronous read across concurrent requests. Release the large buffer
// after a short window; do not keep the database or any IP-to-region cache indefinitely.
let pending: Promise<Lookup | null> | undefined;
function localReader() {
  if (!pending) {
    pending = readCityDatabase(path.resolve("data/dbip-city-lite.mmdb"));
    void pending.then(() => { setTimeout(() => { pending = undefined; }, 60_000).unref(); });
  }
  return pending;
}

export async function withSessionRegions(list: SessionList, load = localReader): Promise<SessionList> {
  const results = new Map<string, SessionRegion | null>();
  let lookup: Lookup | null | undefined;
  for (const { ipAddress: ip } of list.items) {
    if (!ip || results.has(ip) || !isIP(ip)) continue;
    results.set(ip, null);
    try {
      const address = ipaddr.process(ip);
      const range = address.range();
      if (range === "loopback") results.set(ip, { label: "本机", source: "local" });
      else if (["private", "uniqueLocal", "linkLocal"].includes(range)) results.set(ip, { label: "局域网", source: "local" });
      else if (range === "unicast") {
        if (lookup === undefined) lookup = await load();
        const label = lookup && regionLabel(lookup(address.toString()));
        if (label) results.set(ip, { label, source: "dbip" });
      }
    } catch { /* A malformed address or record must not prevent device management. */ }
  }
  return { ...list, items: list.items.map(item => ({ ...item, ipRegion: results.get(item.ipAddress ?? "") ?? null })) };
}
