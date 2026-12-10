import { createHash, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import { readConfig, type AppConfig } from "./config";

export function trustedClientIp(headers: Headers, config: AppConfig = readConfig()) {
  if (!config.trustProxy || !config.proxySecret) return null;
  const key = headers.get("x-limpid-proxy-key") ?? "";
  const sha = (value: string) => createHash("sha256").update(value).digest();
  if (!timingSafeEqual(sha(key), sha(config.proxySecret))) return null;
  const ip = headers.get("x-limpid-client-ip") ?? "";
  return isIP(ip) ? ip : null;
}
export function authenticatedProxyRequest(request: Request, config: AppConfig = readConfig()) {
  const headers = new Headers(request.headers), ip = trustedClientIp(headers, config);
  // Never pass attacker-supplied forwarded headers to the auth library. Only the
  // proxy-authenticated single address survives; proxy key is not stored in sessions.
  for (const key of ["x-forwarded-for", "x-real-ip", "forwarded", "x-limpid-proxy-key", "x-limpid-client-ip"]) headers.delete(key);
  if (ip) headers.set("x-limpid-client-ip", ip);
  return new Request(request, { headers });
}
