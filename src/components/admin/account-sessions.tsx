"use client";

import { useEffect, useRef, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import * as Dialog from "@/components/ui/dialog";
import { apiRequest } from "@/lib/api-client";
import type { AdminSession, SessionList } from "@/lib/maintenance";
import { Icon } from "@/components/icon";
import { fullDay, siteTimeZone } from "@/lib/date-format";
import { Card, FilterChips } from "./admin-page";

const clock = new Intl.DateTimeFormat("zh-CN", { timeZone: siteTimeZone, hourCycle: "h23", hour: "2-digit", minute: "2-digit", second: "2-digit" });

// Narrow tables lose their header row, so each time carries its own label there.
function SessionTime({ label, value }: { label: string; value: string }) {
  return <div className="cell-date" role="cell">
    <span className="session-time-label">{label}</span>
    <time dateTime={value}>{fullDay(value)} <span>{clock.format(new Date(value))}</span></time>
  </div>;
}

/** "Edge · Windows" from a user-agent string; enough to recognise one's own devices. */
function deviceName(agent: string | null) {
  if (!agent) return "未知设备";
  if (/^curl\//i.test(agent)) return "命令行（curl）";
  if (/^node\b/i.test(agent) || /undici/i.test(agent)) return "脚本（Node.js）";
  const browser = /Edg\//.test(agent) ? "Edge" : /OPR\//.test(agent) ? "Opera" : /Firefox\//.test(agent) ? "Firefox" : /Chrome\//.test(agent) ? "Chrome" : /Safari\//.test(agent) ? "Safari" : "浏览器";
  const system = /iPhone|iPad/.test(agent) ? "iOS" : /Android/.test(agent) ? "Android" : /Windows/.test(agent) ? "Windows" : /Mac OS X/.test(agent) ? "macOS" : /Linux/.test(agent) ? "Linux" : "";
  return system ? `${browser} · ${system}` : browser;
}

type SessionView = "active" | "expired";
/** The devices signed in to the admin, the current one first; any other can be signed out. */
export function SettingsSessions() {
  const client = useQueryClient();
  const [pending, setPending] = useState<AdminSession | "others" | null>(null), [confirmError, setConfirmError] = useState("");
  const [view, setView] = useState<SessionView>("active");
  const trigger = useRef<HTMLButtonElement | null>(null);
  const table = useRef<HTMLDivElement>(null), body = useRef<HTMLDivElement>(null);
  const sessions = useQuery({ queryKey: ["maintenance", "sessions"], queryFn: () => apiRequest<SessionList>("/api/admin/maintenance?view=sessions") });
  const revoke = useMutation({ mutationFn: (value: AdminSession | "others") => apiRequest("/api/admin/maintenance", { method: "POST", body: JSON.stringify(value === "others" ? { action: "revoke", scope: "others", confirm: true } : { action: "revoke", scope: "one", id: value.id, createdAt: value.createdAt, confirm: true }) }) });
  const items = [...(sessions.data?.items ?? [])].sort((a, b) => Number(b.current) - Number(a.current));
  const active = items.filter(item => !item.expired), expired = items.filter(item => item.expired);
  const others = active.filter(item => !item.current).length;
  const visible = view === "expired" ? expired : active;
  // The header stays outside the scrolling body, so reserve the body's scrollbar width on the
  // header as well; otherwise its time columns drift left of the rows below.
  useEffect(() => {
    const scroller = body.current, root = table.current;
    if (!scroller || !root) return;
    const measure = () => root.style.setProperty("--session-scrollbar", `${scroller.offsetWidth - scroller.clientWidth}px`);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(scroller);
    return () => observer.disconnect();
  }, [visible.length]);
  const summary = <>
    <span className="sessions-status" role="status">{sessions.data && (others ? `还有 ${others} 个设备保持登录。` : "只有你现在用的这个设备在登录。")}</span>
    {others > 0 && <button type="button" className="btn btn-secondary btn-sm danger-outline" disabled={revoke.isPending} onClick={event => { trigger.current = event.currentTarget; setConfirmError(""); setPending("others"); }}>让其他设备全部退出</button>}
  </>;
  return <Card id="sessions" title="登录设备" className="account-sessions" aside={summary}>
    {expired.length > 0 && <FilterChips<SessionView> label="登录设备" value={view} onChange={setView} options={[{ value: "active", label: "登录中", count: active.length }, { value: "expired", label: "已过期", count: expired.length }]} />}
    {sessions.isError && <p className="error" role="alert">未能读取登录设备。<button type="button" className="text-button" disabled={sessions.isFetching} onClick={() => void sessions.refetch()}>重试</button></p>}
    {visible.length > 0 && <div className="session-table" ref={table} role="table" aria-label="登录设备">
      <div className="session-table-head" role="rowgroup">
        <div className="session-row" role="row">
          <span role="columnheader">设备</span>
          <span role="columnheader">最近使用</span>
          <span role="columnheader">登录到期</span>
          <span role="columnheader" className="sr-only">操作</span>
        </div>
      </div>
      <div className="session-table-body" ref={body} role="rowgroup" tabIndex={0} aria-label="登录设备列表">
        {visible.map(item => <div className="session-row" role="row" key={item.id} data-current={item.current || undefined}>
          <div className="session-device" role="cell">
            <div className="session-name">
              <strong>{deviceName(item.userAgent)}</strong>
              {item.current && <span className="status-badge" data-status="published">当前设备</span>}
              {item.expired && <span className="status-badge" data-status="withdrawn">已过期</span>}
            </div>
            {item.ipAddress && <div className="session-network">
              {item.ipRegion && <span className="session-region"><span className="sr-only">IP 属地：</span>{item.ipRegion.label}</span>}
              <span className="session-ip mono">{item.ipAddress}</span>
            </div>}
          </div>
          <SessionTime label="最近使用" value={item.updatedAt} />
          <SessionTime label="登录到期" value={item.expiresAt} />
          <div className="cell-actions" role="cell">{!item.current && <button className="btn-row danger" disabled={revoke.isPending} onClick={event => { trigger.current = event.currentTarget; setConfirmError(""); setPending(item); }} aria-label={`让设备退出 ${item.id}`}>退出</button>}</div>
        </div>)}
      </div>
    </div>}
    {sessions.isPending && <p className="data-table-empty" role="status">正在读取登录设备…</p>}
    {visible.some(item => item.ipRegion?.source === "dbip") && <p className="session-region-note">
      IP 属地仅供参考。数据来自
      <a className="lk-nav" href="https://db-ip.com/" target="_blank" rel="noopener noreferrer">DB-IP<Icon name="external" className="external" /></a>
    </p>}
    {visible.length > 0 && <div className="card-footer"><span>共 {visible.length} 个</span></div>}
    <Dialog.Root open={!!pending} onOpenChange={value => { if (!value && !revoke.isPending) setPending(null); }}><Dialog.Content variant="confirm" onCloseAutoFocus={event => { event.preventDefault(); trigger.current?.focus(); }}>
      <Dialog.Title>{pending === "others" ? "让其他设备全部退出" : "让这个设备退出"}</Dialog.Title>
      <Dialog.Description>{pending === "others" ? `除你现在用的设备外，其余 ${items.filter(item => !item.current).length} 个登录会立即失效。` : `${pending ? deviceName(pending.userAgent) : ""} 的登录会立即失效。`}对方需要重新输入密码才能进入后台；密码和内容都不会改变。</Dialog.Description>
      {confirmError && <p className="form-error" role="alert">{confirmError}</p>}
      <div className="dialog-actions"><Dialog.Close asChild><button className="btn btn-secondary" disabled={revoke.isPending}>取消</button></Dialog.Close><button className="btn btn-danger" disabled={revoke.isPending} onClick={() => { if (pending) void revoke.mutateAsync(pending).then(() => { setPending(null); setConfirmError(""); return client.invalidateQueries({ queryKey: ["maintenance"] }); }).catch(failure => setConfirmError(failure.message)); }}>{revoke.isPending ? "正在处理…" : "确认退出"}</button></div>
    </Dialog.Content></Dialog.Root>
  </Card>;
}
