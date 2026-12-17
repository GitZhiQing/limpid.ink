import { createWriteStream } from "node:fs";
import { mkdir, readFile, rename, rm, stat } from "node:fs/promises";
import { isIP } from "node:net";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createGunzip } from "node:zlib";
import ipaddr from "ipaddr.js";
import { Reader, type CityResponse } from "mmdb-lib";
import cities from "@province-city-china/city";
import provinces from "@province-city-china/province";
import { pinyin } from "pinyin-pro";
import type { SessionList, SessionRegion } from "@/lib/maintenance";
import { readConfig } from "./config";

type Place = { names?: { "zh-CN"?: string; en?: string } };
type City = { country?: Place & { iso_code?: string }; subdivisions?: Place[]; city?: Place };
type Lookup = ((ip: string) => City | null) & { buildEpoch?: Date };

const CITY_DATABASE_MAX_BYTES = 192 * 1024 * 1024;
const CITY_DATABASE_TIMEOUT_MS = 5 * 60_000;
const CITY_DATABASE_WAIT_MS = 15_000;
const CITY_DATABASE_RETRY_MS = 10 * 60_000;
const cityDatabasePath = () => path.resolve("data", "dbip-city-lite.mmdb");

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

// This file is outside public/ and independent of both the SQLite file and logins.
export async function readCityDatabase(filename: string): Promise<Lookup | null> {
  try {
    const info = await stat(filename);
    if (!info.isFile() || info.size < 1024 || info.size > CITY_DATABASE_MAX_BYTES) return null;
    const reader = new Reader<CityResponse>(await readFile(filename));
    if (reader.metadata.databaseType !== "DBIP-City-Lite") return null;
    const lookup: Lookup = ip => reader.get(ip);
    const epoch = reader.metadata.buildEpoch;
    if (epoch instanceof Date && Number.isFinite(epoch.getTime())) lookup.buildEpoch = epoch;
    return lookup;
  } catch { return null; }
}

function monthKey(date: Date) {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}
export function cityDatabaseMonths(now: Date, includePrevious: boolean) {
  const first = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const months = [monthKey(first)];
  if (includePrevious) months.push(monthKey(new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() - 1, 1))));
  return months;
}
export function cityDatabaseUrl(month: string) {
  return `https://download.db-ip.com/free/dbip-city-lite-${month}.mmdb.gz`;
}
export function cityDatabaseStale(buildEpoch: Date | undefined, now = new Date()) {
  return Boolean(buildEpoch && Number.isFinite(buildEpoch.getTime()) && monthKey(buildEpoch) < monthKey(now));
}

async function discard(response: Response) {
  try { await response.body?.cancel(); } catch { /* nothing left to read */ }
}

/** Download one monthly DB-IP City Lite archive, validate it and atomically replace `file`. */
export async function downloadCityDatabase({ file, month, fetchImpl = fetch, validate = readCityDatabase }: {
  file: string; month: string; fetchImpl?: typeof fetch; validate?: (filename: string) => Promise<Lookup | null>;
}): Promise<boolean> {
  const response = await fetchImpl(cityDatabaseUrl(month), {
    headers: { "accept-encoding": "identity" }, redirect: "follow", signal: AbortSignal.timeout(CITY_DATABASE_TIMEOUT_MS)
  });
  if (response.status === 404) { await discard(response); return false; }
  if (!response.ok || !response.body) { await discard(response); throw new Error(`下载失败（HTTP ${response.status}）`); }
  const directory = path.dirname(file);
  await mkdir(directory, { recursive: true });
  const temporary = path.join(directory, `.dbip-city-lite.${process.pid}.${Date.now()}.download`);
  try {
    let bytes = 0;
    const limit = new Transform({
      transform(chunk, _encoding, callback) {
        bytes += chunk.length;
        if (bytes > CITY_DATABASE_MAX_BYTES) callback(new Error("IP 属地库超过大小上限。"));
        else callback(null, chunk);
      }
    });
    const stream = Readable.fromWeb(response.body as import("node:stream/web").ReadableStream<Uint8Array>);
    await pipeline(stream, createGunzip(), limit, createWriteStream(temporary, { mode: 0o600 }));
    if (!await validate(temporary)) throw new Error("不是有效的 DB-IP City Lite 数据库。");
    await rename(temporary, file);
    return true;
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}

function autoIpDatabaseEnabled() {
  try { return readConfig().autoIpDatabase; } catch { return false; }
}

// Share one asynchronous read across concurrent requests. Release the large buffer
// after a short window; do not keep the database or any IP-to-region cache indefinitely.
let pending: Promise<Lookup | null> | undefined;
let provisioning: Promise<boolean> | undefined;
let lastAttempt = 0;

function provisionCityDatabase(initial: boolean): Promise<boolean> {
  if (provisioning) return provisioning;
  if (Date.now() - lastAttempt < CITY_DATABASE_RETRY_MS) return Promise.resolve(false);
  lastAttempt = Date.now();
  const file = cityDatabasePath();
  let job: Promise<boolean>;
  job = (async () => {
    try {
      for (const month of cityDatabaseMonths(new Date(), initial)) {
        if (await downloadCityDatabase({ file, month })) {
          pending = undefined;
          console.log(`[limpid] IP 属地库已更新（${month}）`);
          return true;
        }
      }
    } catch (error) {
      console.warn("[limpid] IP 属地库自动更新失败：", error instanceof Error ? error.message : "未知错误");
    }
    return false;
  })().finally(() => { if (provisioning === job) provisioning = undefined; });
  provisioning = job;
  return job;
}

async function loadCityLookup(): Promise<Lookup | null> {
  const file = cityDatabasePath();
  const lookup = await readCityDatabase(file);
  if (!autoIpDatabaseEnabled()) return lookup;
  if (lookup) {
    if (cityDatabaseStale(lookup.buildEpoch)) void provisionCityDatabase(false);
    return lookup;
  }
  const job = provisionCityDatabase(true);
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([job, new Promise<void>(resolve => { timer = setTimeout(resolve, CITY_DATABASE_WAIT_MS); timer.unref?.(); })]);
  if (timer) clearTimeout(timer);
  return readCityDatabase(file);
}

/** Called once at server startup: fetch the database in the background when it is missing. */
export function startCityDatabaseProvisioning() {
  if (!autoIpDatabaseEnabled()) return;
  void stat(cityDatabasePath()).then(() => undefined, () => provisionCityDatabase(true)).catch(() => {});
}

function localReader() {
  if (!pending) {
    const job = loadCityLookup();
    pending = job;
    void job.finally(() => { setTimeout(() => { if (pending === job) pending = undefined; }, 60_000).unref(); }).catch(() => {});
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
