"use client";

import { Fragment, useRef, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import * as Dialog from "@radix-ui/react-dialog";
import { apiRequest } from "@/lib/api-client";
import type { AdminSession, AuditPage, SessionList, IntegrityRun, MaintenanceOverview } from "@/lib/maintenance";
import type { IntegrityReport } from "@/lib/backup";
import { Pager } from "./pager";
import { Card, FilterChips, PageHeading, Toolbar } from "./admin-page";
import { IntegrityDetails } from "./maintenance-workspace";
import { auditLabel } from "@/lib/audit-labels";

const date = (value: string) => new Date(value).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai", hour12: false });
const short = (value: string) => new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(value));
const shortId = (value: string) => value.length > 14 ? `${value.slice(0, 8)}…` : value;

/** "Edge · Windows" from a user-agent string; enough to recognise one's own devices. */
export function deviceName(agent: string | null) {
  if (!agent) return "未知设备";
  if (/^curl\//i.test(agent)) return "命令行（curl）";
  if (/^node\b/i.test(agent) || /undici/i.test(agent)) return "脚本（Node.js）";
  const browser = /Edg\//.test(agent) ? "Edge" : /OPR\//.test(agent) ? "Opera" : /Firefox\//.test(agent) ? "Firefox" : /Chrome\//.test(agent) ? "Chrome" : /Safari\//.test(agent) ? "Safari" : "浏览器";
  const system = /iPhone|iPad/.test(agent) ? "iOS" : /Android/.test(agent) ? "Android" : /Windows/.test(agent) ? "Windows" : /Mac OS X/.test(agent) ? "macOS" : /Linux/.test(agent) ? "Linux" : "";
  return system ? `${browser} · ${system}` : browser;
}

/** Data check: what it does and the button, beside the history of past checks. */
export function MaintenanceChecks({ lastCheck, onResult, onError }: { lastCheck: MaintenanceOverview["lastCheck"]; onResult: (value: { title: string; report: IntegrityReport }) => void; onError: (message: string) => void }) {
  const client = useQueryClient();
  const checks = useQuery({ queryKey: ["maintenance", "checks"], queryFn: () => apiRequest<{ items: IntegrityRun[] }>("/api/admin/maintenance?view=checks") });
  const check = useMutation({ mutationFn: () => apiRequest<IntegrityReport>("/api/admin/maintenance", { method: "POST", body: JSON.stringify({ action: "check" }) }) });
  const items = checks.data?.items ?? [];
  return <div className="admin-split maintenance-checks">
    <Card title={<span id="check-title">检查站点数据是否完好</span>} aside={lastCheck
      ? <span className="maintenance-check-state"><span className="status-badge" data-status={lastCheck.ok ? "published" : "failed"}>{lastCheck.ok ? "上次检查正常" : "上次检查发现问题"}</span></span>
      : <span className="maintenance-check-state"><span className="status-badge" data-status="changed">还没检查过</span></span>}>
      <div className="card-body stack">
        <p className="maintenance-copy">逐一核对数据库和每一张图片文件：数据库有没有损坏、文章引用的图片是否都在、公开内容是否完整。发现问题会说明是哪一项。</p>
        <dl className="facts">
          <dt>上次检查</dt><dd className="mono">{lastCheck ? date(lastCheck.at) : <span className="muted">还没检查过</span>}</dd>
          {lastCheck && !lastCheck.ok && lastCheck.code && <><dt>问题</dt><dd className="mono">{lastCheck.code}</dd></>}
          <dt>会改动什么</dt><dd>什么都不改，只读取。图片多时可能需要一会儿。</dd>
        </dl>
        <div><button className="btn btn-primary" disabled={check.isPending} onClick={() => { onError(""); void check.mutateAsync().then(report => onResult({ title: "检查完成，数据完好", report })).catch(failure => onError(failure.message)).finally(() => void client.invalidateQueries({ queryKey: ["maintenance"] })); }}>{check.isPending ? "正在检查…" : "检查站点数据"}</button></div>
      </div>
    </Card>
    <Card title={<span id="check-history-title">检查历史</span>} aside={items.length ? `${items.length} 次` : undefined} className="table-card">
      {items.length > 0 && <table className="data-table check-table">
        <thead><tr><th scope="col">时间</th><th scope="col">结果</th><th scope="col">问题</th></tr></thead>
        <tbody>{items.map(item => <tr key={item.id}>
          <td className="cell-date"><time dateTime={item.checkedAt}>{date(item.checkedAt)}</time></td>
          <td className="cell-nowrap"><span className="status-badge" data-status={item.ok ? "published" : "failed"}>{item.ok ? "正常" : "发现问题"}</span></td>
          <td className="cell-fill mono">{!item.ok && item.code ? item.code : <span className="none">—</span>}</td>
        </tr>)}</tbody>
      </table>}
      {checks.data && !items.length && <p className="data-table-empty">还没有检查记录。</p>}
      {checks.isPending && <p className="data-table-empty" role="status">正在读取…</p>}
    </Card>
  </div>;
}

type SessionView = "active" | "all";
export function MaintenanceSessions() {
  const client = useQueryClient();
  const [pending, setPending] = useState<AdminSession | "others" | null>(null), [error, setError] = useState("");
  const [view, setView] = useState<SessionView>("active"), [showAll, setShowAll] = useState(false);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const sessions = useQuery({ queryKey: ["maintenance", "sessions"], queryFn: () => apiRequest<SessionList>("/api/admin/maintenance?view=sessions") });
  const revoke = useMutation({ mutationFn: (value: AdminSession | "others") => apiRequest("/api/admin/maintenance", { method: "POST", body: JSON.stringify(value === "others" ? { action: "revoke", scope: "others", confirm: true } : { action: "revoke", scope: "one", id: value.id, createdAt: value.createdAt, confirm: true }) }) });
  // The current device first, then the most recently used. Only the first ten show until asked.
  const items = [...(sessions.data?.items ?? [])].sort((a, b) => Number(b.current) - Number(a.current));
  const active = items.filter(item => !item.expired), expired = items.filter(item => item.expired);
  const others = active.filter(item => !item.current).length;
  const visible = view === "all" ? items : active;
  const shown = showAll ? visible : visible.slice(0, 10);
  return <section aria-labelledby="sessions-title" className="maintenance-sessions">
    <Toolbar>
      <h2 id="sessions-title" className="sr-only">登录设备</h2>
      <FilterChips<SessionView> label="登录设备" value={view} onChange={next => { setView(next); setShowAll(false); }} options={[{ value: "active", label: "登录中", count: active.length }, { value: "all", label: "包括已过期", count: items.length, hidden: !expired.length }]} />
      <p className="admin-toolbar-note">{others ? `除了这台，还有 ${others} 个设备保持登录。不认识的请让它退出。` : "只有你现在用的这个设备在登录。"}</p>
      <button className="btn btn-secondary btn-sm danger-outline" disabled={revoke.isPending || !others} onClick={event => { trigger.current = event.currentTarget; setPending("others"); }}>让其他设备全部退出</button>
    </Toolbar>
    {error && <p className="error" role="alert">{error}</p>}
    <Card className="table-card">
      {shown.length > 0 && <table className="data-table session-table">
        <thead><tr><th scope="col">设备</th><th scope="col">最近使用</th><th scope="col">登录到期</th><th scope="col"><span className="sr-only">操作</span></th></tr></thead>
        <tbody>{shown.map(item => <tr key={item.id} data-current={item.current || undefined}>
          <td className="cell-fill session-device"><strong>{deviceName(item.userAgent)}</strong>{item.current && <span className="status-badge" data-status="published">当前设备</span>}{item.expired && <span className="status-badge" data-status="withdrawn">已过期</span>}{item.ipAddress && <span className="session-ip mono">{item.ipAddress}</span>}</td>
          <td className="cell-date">{date(item.updatedAt)}</td>
          <td className="cell-date">{date(item.expiresAt)}</td>
          <td className="cell-actions">{!item.current && <button className="btn-row danger" disabled={revoke.isPending} onClick={event => { trigger.current = event.currentTarget; setPending(item); }} aria-label={`让设备退出 ${item.id}`}>退出</button>}</td>
        </tr>)}</tbody>
      </table>}
      {sessions.isPending && <p className="data-table-empty" role="status">正在读取登录设备…</p>}
      {visible.length > 10 && <div className="card-footer"><span>共 {visible.length} 个</span><button className="text-button" onClick={() => setShowAll(value => !value)}>{showAll ? "只显示最近 10 个" : `显示其余 ${visible.length - 10} 个`}</button></div>}
    </Card>
    <Dialog.Root open={!!pending} onOpenChange={value => { if (!value && !revoke.isPending) setPending(null); }}><Dialog.Portal><Dialog.Overlay className="dialog-overlay" /><Dialog.Content className="confirm-dialog" onCloseAutoFocus={event => { event.preventDefault(); trigger.current?.focus(); }}>
      <Dialog.Title>{pending === "others" ? "让其他设备全部退出" : "让这个设备退出"}</Dialog.Title>
      <Dialog.Description>{pending === "others" ? `除你现在用的设备外，其余 ${items.filter(item => !item.current).length} 个登录会立即失效。` : `${pending ? deviceName(pending.userAgent) : ""} 的登录会立即失效。`}对方需要重新输入密码才能进入后台；密码和内容都不会改变。</Dialog.Description>
      <div className="dialog-actions"><Dialog.Close asChild><button className="btn btn-secondary" disabled={revoke.isPending}>取消</button></Dialog.Close><button className="btn btn-danger" disabled={revoke.isPending} onClick={() => { if (pending) void revoke.mutateAsync(pending).then(() => { setPending(null); setError(""); return client.invalidateQueries({ queryKey: ["maintenance"] }); }).catch(failure => { setError(failure.message); setPending(null); }); }}>{revoke.isPending ? "正在处理…" : "确认退出"}</button></div>
    </Dialog.Content></Dialog.Portal></Dialog.Root>
  </section>;
}

/** The activity log: filters in the toolbar, one row per entry; "详情" unfolds the raw record under it. */
export function MaintenanceAudit() {
  const [page, setPage] = useState(1), [action, setAction] = useState(""), [resource, setResource] = useState("");
  const [from, setFrom] = useState(""), [to, setTo] = useState("");
  const [logins, setLogins] = useState(false), [more, setMore] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  const params = new URLSearchParams({ view: "audit", page: String(page), action, resource, kind: action ? "all" : logins ? "all" : "content" });
  if (from) params.set("from", from); if (to) params.set("to", to);
  const audit = useQuery({ queryKey: ["maintenance", "audit", page, action, resource, from, to, logins], queryFn: () => apiRequest<AuditPage>(`/api/admin/maintenance?${params}`) });
  const filtered = !!(action || resource || from || to);
  const reset = () => { setPage(1); setExpanded(null); };
  return <section aria-labelledby="audit-title" className="maintenance-audit">
    <h2 id="audit-title" className="sr-only">操作记录</h2>
    <div className="lk-toolbar maintenance-filter-bar">
      <label className="sr-only" htmlFor="audit-action">操作</label>
      <select id="audit-action" aria-label="操作" value={action} onChange={event => { setAction(event.target.value); reset(); }}><option value="">全部操作</option>{audit.data?.actions.map(value => <option key={value} value={value}>{auditLabel(value)}</option>)}</select>
      <label className="toolbar-field">从<input type="date" value={from} onChange={event => { setFrom(event.target.value); reset(); }} /></label>
      <label className="toolbar-field">到<input type="date" value={to} onChange={event => { setTo(event.target.value); reset(); }} /></label>
      <label className="maintenance-toggle"><input type="checkbox" checked={logins} disabled={!!action} onChange={event => { setLogins(event.target.checked); reset(); }} />包括登录记录</label>
      <button className="text-button quiet" aria-expanded={more} onClick={() => setMore(value => !value)}>{more ? "收起编号" : "按编号查找"}</button>
      {filtered && <button className="text-button" onClick={() => { setAction(""); setResource(""); setFrom(""); setTo(""); reset(); }}>清除筛选</button>}
      <p className="admin-toolbar-count" role="status">{audit.data ? `${audit.data.total} 条${!logins && !action && audit.data.logins ? ` · 另有 ${audit.data.logins} 次登录未显示` : ""}` : ""}</p>
    </div>
    {more && <div className="lk-toolbar"><label className="toolbar-field maintenance-id-filter">编号<input value={resource} placeholder="文章、图片、备份等的编号，可只填一部分" onChange={event => { setResource(event.target.value); reset(); }} maxLength={100} spellCheck={false} /></label></div>}
    {audit.error && <p className="error" role="alert">{audit.error.message}</p>}
    <Card className="table-card">
      {!!audit.data?.items.length && <table className="data-table audit-table">
        <thead><tr><th scope="col">时间</th><th scope="col">操作</th><th scope="col">对象</th><th scope="col"><span className="sr-only">详情</span></th></tr></thead>
        <tbody>{audit.data.items.map(item => {
          const open = expanded === item.id;
          return <Fragment key={item.id}>
            <tr data-expanded={open || undefined}>
              <td className="cell-date"><time dateTime={item.createdAt} title={date(item.createdAt)}>{short(item.createdAt)}</time></td>
              <td className="cell-nowrap">{auditLabel(item.action)}</td>
              <td className="cell-fill audit-subject">{item.subject ?? <span className="mono muted" title={item.resourceId}>{shortId(item.resourceId)}</span>}</td>
              <td className="cell-actions"><button className="btn-row row-details" aria-expanded={open} aria-controls={`audit-${item.id}`} onClick={() => setExpanded(open ? null : item.id)}>{open ? "收起" : "详情"}</button></td>
            </tr>
            {open && <tr className="audit-details-row" id={`audit-${item.id}`}><td colSpan={4}>
              <dl className="facts"><dt>操作代码</dt><dd className="mono">{item.action}</dd><dt>对象编号</dt><dd className="mono">{item.resourceId}</dd><dt>完整时间</dt><dd className="mono">{date(item.createdAt)}</dd>
                {Object.entries(item.details).map(([key, value]) => <Fragment key={key}><dt className="mono">{key}</dt><dd className="mono">{String(value)}</dd></Fragment>)}</dl>
            </td></tr>}
          </Fragment>;
        })}</tbody>
      </table>}
      {audit.isPending && <p className="data-table-empty" role="status">正在读取操作记录…</p>}
      {audit.data && !audit.data.items.length && <p className="data-table-empty">{filtered ? "没有符合条件的记录。" : "还没有操作记录。"}</p>}
      {audit.data && audit.data.pages > 1 && <div className="card-footer"><span>共 {audit.data.total} 条</span><Pager page={audit.data.page} pages={audit.data.pages} go={value => { setPage(value); setExpanded(null); }} label="操作记录分页" /></div>}
    </Card>
  </section>;
}

/* The record sections of the settings (plan 4.2, 2026-12-14; before: tabs of /admin/maintenance):
   数据检查, 登录设备, 操作记录. Each is its own page with a heading that says how things stand. */
export function SettingsRecords({ section, overview: initial }: { section: "checks" | "sessions" | "audit"; overview: MaintenanceOverview }) {
  const overview = useQuery({ queryKey: ["maintenance", "overview"], queryFn: () => apiRequest<MaintenanceOverview>("/api/admin/maintenance?view=overview"), initialData: initial });
  const [result, setResult] = useState<{ title: string; report: IntegrityReport } | null>(null);
  const [error, setError] = useState("");
  const status = overview.data;
  const summary = section === "checks"
    ? status.lastCheck ? (status.lastCheck.ok ? `上次检查正常（${short(status.lastCheck.at)}）` : "上次检查发现问题") : "数据还没检查过"
    : section === "sessions" ? (status.otherSessions ? `另有 ${status.otherSessions} 个设备登录中` : "只有当前设备登录") : undefined;
  return <section className="maintenance-workspace" aria-labelledby="records-title">
    <PageHeading title={section === "checks" ? "数据检查" : section === "sessions" ? "登录设备" : "操作记录"} summary={summary && <span className="maintenance-status">{summary}</span>} />
    {error && <div className="management-error" role="alert"><p>{error}</p><span>现在的数据没有被改动。</span></div>}
    {result && <section className="maintenance-result" aria-label={result.title}><h2 aria-live="polite">{result.title}</h2><IntegrityDetails report={result.report} /></section>}
    {section === "checks" && <MaintenanceChecks lastCheck={status.lastCheck} onResult={value => { setError(""); setResult(value); }} onError={message => { setResult(null); setError(message); }} />}
    {section === "sessions" && <MaintenanceSessions />}
    {section === "audit" && <MaintenanceAudit />}
  </section>;
}
