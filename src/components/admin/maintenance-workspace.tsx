"use client";

import { useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as Dialog from "@radix-ui/react-dialog";
import { apiRequest } from "@/lib/api-client";
import { bytesLabel } from "@/lib/media";
import { MaintenanceAudit, MaintenanceChecks, MaintenanceSessions } from "./maintenance-records";
import { Pager } from "./pager";
import { Card, PageHeading } from "./admin-page";
import { Drawer, DrawerButton, DrawerHead, DrawerProvider, DrawerSection, useDrawer, useDrawerRow } from "./admin-drawer";
import type { BackupList, BackupSummary, IntegrityReport, RecoveryResult, RetentionPlan, VerificationResult } from "@/lib/backup";
import type { MaintenanceOverview, SessionList } from "@/lib/maintenance";

export function relative(value: string) {
  const minutes = Math.round((Date.now() - new Date(value).getTime()) / 60000);
  if (minutes < 1) return "刚刚";
  if (minutes < 60) return `${minutes} 分钟前`;
  if (minutes < 60 * 24) return `${Math.round(minutes / 60)} 小时前`;
  if (minutes < 60 * 24 * 30) return `${Math.round(minutes / 60 / 24)} 天前`;
  return new Date(value).toLocaleDateString("zh-CN", { timeZone: "Asia/Shanghai" });
}
const day = (value: string) => {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(new Date(value)).map(part => [part.type, part.value]));
  return `${parts.month} 月 ${parts.day} 日 ${parts.hour}:${parts.minute}`;
};

export const tabs = [["backups", "备份"], ["checks", "数据检查"], ["sessions", "登录设备"], ["audit", "操作记录"]] as const;
export type Tab = typeof tabs[number][0];
type Pending = { action: "create" } | { action: "restore"; item: BackupSummary };
type Created = { item: BackupSummary; verified: true; auditRecorded: boolean; root: string; verification: VerificationResult };
type Result = { title: string; report?: IntegrityReport; recovery?: RecoveryResult; root?: string; warning?: string };
const ABOUT = "about-backups";

export function IntegrityDetails({ report }: { report: IntegrityReport }) {
  return <><p>数据库结构、文章与图片的对应关系、公开内容都正常；{report.originals} 张原图和 {report.mediaFiles} 个图片文件都已逐一核对。</p><p className="muted">公开文章 {report.inventory.publicPosts} 篇 · 公开小记 {report.inventory.publicMoments} 条 · 公开图片 {report.inventory.publicMedia.length} 张</p>{report.warnings.map(text => <p key={text} className="muted">{text}</p>)}</>;
}

type Props = { initial: BackupList; retention: RetentionPlan; overview: MaintenanceOverview; initialItem: string | null };
export function MaintenanceWorkspace(props: Props) {
  return <DrawerProvider initial={props.initialItem}><Maintenance {...props} /></DrawerProvider>;
}

function Maintenance({ initial, retention: initialRetention, overview: initialOverview }: Props) {
  const client = useQueryClient();
  const drawer = useDrawer();
  const router = useRouter(), pathname = usePathname(), params = useSearchParams();
  const requested = params.get("tab");
  const [tab, setTab] = useState<Tab>(tabs.some(([value]) => value === requested) ? requested as Tab : "backups");
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const returnFocus = useRef<HTMLButtonElement | null>(null);
  const [page, setPage] = useState(1);
  const [pending, setPending] = useState<Pending | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState("");
  const [failed, setFailed] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState("");
  const query = useQuery({ queryKey: ["backups", page], queryFn: () => apiRequest<BackupList>(`/api/admin/backups?page=${page}`), initialData: page === 1 ? initial : undefined });
  const overview = useQuery({ queryKey: ["maintenance", "overview"], queryFn: () => apiRequest<MaintenanceOverview>("/api/admin/maintenance?view=overview"), initialData: initialOverview });
  const retention = useQuery({ queryKey: ["backups", "retention"], queryFn: () => apiRequest<RetentionPlan>("/api/admin/backups", { method: "POST", body: JSON.stringify({ action: "retention" }) }), initialData: initialRetention, staleTime: Infinity });
  const operation = useMutation({ mutationFn: (input: unknown) => apiRequest<Created | VerificationResult | RecoveryResult>("/api/admin/backups", { method: "POST", body: JSON.stringify(input) }) });
  const busy = operation.isPending;
  const total = query.data?.total ?? initial.total;
  const latest = (page === 1 ? query.data?.items : initial.items)?.find(item => item.status === "complete");
  const status = overview.data;
  const checks = status.checks;
  const row = useDrawerRow();
  const items = query.data?.items ?? [];
  const openBackup = drawer.open?.startsWith("backup:") ? items.find(item => `backup:${item.id}` === drawer.open) ?? null : null;
  const local = initial.mode === "development" ? "--local " : "";

  function choose(next: Tab, focus = false) {
    setTab(next); setResult(null); setError(""); setNotice("");
    const search = new URLSearchParams(window.location.search);
    if (next === "backups") search.delete("tab"); else search.set("tab", next);
    router.replace(`${pathname}${search.size ? `?${search}` : ""}`, { scroll: false });
    if (focus) tabRefs.current[next]?.focus();
  }
  function tabKeys(event: React.KeyboardEvent) {
    const index = tabs.findIndex(([value]) => value === tab);
    const next = event.key === "ArrowRight" ? index + 1 : event.key === "ArrowLeft" ? index - 1 : event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : null;
    if (next === null) return;
    event.preventDefault(); choose(tabs[(next + tabs.length) % tabs.length][0], true);
  }
  function refresh() { void client.invalidateQueries({ queryKey: ["backups"] }); void client.invalidateQueries({ queryKey: ["maintenance"] }); }
  async function run(input: { action: "create" | "verify" | "restore"; id?: string }) {
    setError(""); setResult(null); setNotice("");
    try {
      const response = await operation.mutateAsync({ ...input, ...(input.action === "restore" ? { confirmIsolation: true } : {}) });
      if (input.action === "create") {
        const created = response as Created;
        setResult({ title: "备份完成，已核对文件完好", report: created.verification.report, root: created.root, warning: created.auditRecorded ? undefined : "备份已完成，但这次操作没能写进操作记录，请检查数据库状态。" });
        setPage(1); if (tab !== "backups") choose("backups");
      } else if (input.action === "verify") {
        const checked = response as VerificationResult;
        setFailed(value => { const { [checked.id]: _, ...rest } = value; return rest; });
        setResult({ title: "这份备份完好", report: checked.report });
      } else {
        const restored = response as RecoveryResult;
        setResult({ title: "恢复副本已生成，现在的站点没有变化", report: restored.report, recovery: restored });
      }
      setPending(null);
    } catch (failure) {
      const message = failure instanceof Error ? failure.message : "操作未成功，现在的数据没有被覆盖。";
      if (input.id) setFailed(value => ({ ...value, [input.id!]: message }));
      setError(message); setPending(null);
    } finally { refresh(); }
  }
  function badge(item: BackupSummary) {
    const check = checks[item.id], problem = failed[item.id];
    return item.status !== "complete" ? <span className="status-badge" data-status="withdrawn">不能使用</span>
      : problem ? <span className="status-badge" data-status="failed" title={problem}>核对未通过</span>
      : check ? <span className="status-badge" data-status="published" title={`核对于 ${day(check.at)}`}>已核对</span>
      : <span className="status-badge" data-status="draft">未核对</span>;
  }

  const feedback = <>
    {(error || query.error) && <div className="management-error" role="alert"><p>{error || query.error?.message}</p><span>现在的数据、媒体和配置没有被覆盖或删除。</span></div>}
    {notice && <p className="admin-notice" role="status">{notice}</p>}
    {result && <section className="maintenance-result" aria-label={result.title}>
      <h2 aria-live="polite">{result.title}</h2>
      {result.report && <IntegrityDetails report={result.report} />}
      {result.warning && <p className="error">{result.warning}</p>}
      {result.root && <p className="mono maintenance-path">{result.root}</p>}
      {result.recovery && <>
        <p>副本放在一个新的独立目录里。复制过去的 {result.recovery.sessionsRevoked} 个登录都已失效，预览副本时需要重新登录。现在的数据库、图片和配置都没有改动。</p>
        <ol className="maintenance-next-steps">
          <li>在服务器上预览副本（只能从本机访问）：<code className="mono">npm run restore:preview -- {local}--id {result.recovery.id}</code></li>
          <li>确认没问题后，查看切换步骤：<code className="mono">npm run restore:plan -- {local}--id {result.recovery.id}</code></li>
        </ol>
        <details className="disclosure"><summary>副本位置</summary><p className="mono maintenance-path">{result.recovery.databasePath}</p></details>
      </>}
    </section>}
  </>;
  const otherSessions = status.otherSessions;
  const checkOk = !!status.lastCheck?.ok;
  const summary = [latest?.createdAt ? `最近备份 ${relative(latest.createdAt)}` : "还没有备份", status.lastCheck ? (status.lastCheck.ok ? `数据检查正常（${relative(status.lastCheck.at)}）` : "上次数据检查发现问题") : "数据还没检查过", otherSessions ? `另有 ${otherSessions} 个设备登录中` : "只有当前设备登录"];

  return <section className="management-workspace maintenance-workspace">
    <PageHeading title="维护" summary={<span className="maintenance-status">{summary.join(" · ")}</span>}>
      <button className="btn btn-secondary" aria-expanded={drawer.open === ABOUT} onClick={event => drawer.open === ABOUT ? drawer.close() : drawer.show(ABOUT, event.currentTarget)}>关于备份</button>
      <button className="btn btn-primary" disabled={busy} onClick={event => { returnFocus.current = event.currentTarget; setPending({ action: "create" }); }}>立即备份</button>
    </PageHeading>

    {/* Status card: each part either fine (a tick) or worth a look, with the way to act on it. */}
    <section className="admin-card health-card" aria-label="站点状态">
      <div data-state={latest ? "ok" : "attention"}><span className="health-icon" aria-hidden="true">{latest ? "✓" : "!"}</span><div><b>{latest?.createdAt ? "备份" : "还没有备份"}</b><p>{latest?.createdAt ? `最近一次 ${relative(latest.createdAt)} · 共 ${total} 份` : "点“立即备份”创建第一份"}</p></div></div>
      <div data-state={checkOk ? "ok" : "attention"}><span className="health-icon" aria-hidden="true">{checkOk ? "✓" : "!"}</span><div><b>{status.lastCheck ? (status.lastCheck.ok ? "数据检查正常" : "上次检查发现问题") : "数据还没检查过"}</b><p>{status.lastCheck ? (status.lastCheck.ok ? relative(status.lastCheck.at) : "到“数据检查”查看是哪一项") : "核对数据库和每一张图片，只读不改"}</p></div>{!checkOk && <button className="btn btn-secondary btn-sm" onClick={() => choose("checks")}>{status.lastCheck ? "查看" : "检查"}</button>}</div>
      <div data-state={otherSessions ? "attention" : "ok"}><span className="health-icon" aria-hidden="true">{otherSessions ? "!" : "✓"}</span><div><b>{otherSessions ? `另有 ${otherSessions} 个设备登录中` : "只有当前设备登录"}</b><p>{otherSessions ? "不认识的设备请让它退出" : "没有其他设备保持登录"}</p></div>{otherSessions > 0 && <button className="btn btn-secondary btn-sm" onClick={() => choose("sessions")}>查看</button>}</div>
    </section>

    <div className="maintenance-tabs" role="tablist" aria-label="维护内容" onKeyDown={tabKeys}>
      {tabs.map(([value, label]) => <button key={value} ref={node => { tabRefs.current[value] = node; }} id={`maintenance-tab-${value}`} role="tab" aria-selected={tab === value} aria-controls={`maintenance-panel-${value}`} tabIndex={tab === value ? 0 : -1} onClick={() => choose(value)}>
        {label}{value === "backups" && <span className="maintenance-tab-count">{total}</span>}
        {((value === "checks" && !checkOk) || (value === "sessions" && otherSessions > 0)) && <span className="maintenance-tab-flag" aria-label="需要留意" />}
      </button>)}
    </div>

    {/* Feedback appears where the action was taken: in the backup's drawer while it is open (on a phone
        the drawer covers the page), otherwise here under the tabs. */}
    {!openBackup && feedback}

    {tab === "backups" && <div id="maintenance-panel-backups" role="tabpanel" aria-labelledby="maintenance-tab-backups" className="maintenance-panel">
      <Card className="table-card" label="备份列表">
        {!!items.length && <table className="data-table backup-table">
          <thead><tr><th scope="col">时间</th><th scope="col">内容</th><th scope="col" className="cell-number">大小</th><th scope="col">核对</th><th scope="col"><span className="sr-only">操作</span></th></tr></thead>
          <tbody>{items.map(item => <tr key={item.id} data-backup-id={item.id} {...row(`backup:${item.id}`)}>
            <td className="cell-nowrap"><strong className="backup-when">{item.createdAt ? day(item.createdAt) : "未完成的备份"}</strong>{item.createdAt && <span className="backup-ago">{relative(item.createdAt)}</span>}</td>
            <td className="cell-fill">{item.status === "complete" ? `${item.articles} 篇文章 · ${item.revisions} 个版本 · ${item.media} 张图片` : <span className="muted">{item.warnings.join(" ")}</span>}</td>
            <td className="cell-number">{item.status === "complete" ? bytesLabel(item.bytes) : "—"}</td>
            <td className="cell-nowrap">{badge(item)}</td>
            <td className="cell-actions"><DrawerButton drawerKey={`backup:${item.id}`} label={`备份操作 ${item.id}`}>恢复…<span aria-hidden="true"> ›</span></DrawerButton></td>
          </tr>)}</tbody>
        </table>}
        {!query.isFetching && !items.length && <p className="data-table-empty">还没有备份。点“立即备份”创建第一份。</p>}
        {query.data && query.data.pages > 1 && <div className="card-footer"><span>共 {total} 份</span><Pager page={query.data.page} pages={query.data.pages} go={setPage} disabled={busy} label="备份分页" /></div>}
        {busy && <p className="muted maintenance-busy" role="status">正在逐一核对文件，请等它完成…</p>}
      </Card>
    </div>}
    {tab === "checks" && <div id="maintenance-panel-checks" role="tabpanel" aria-labelledby="maintenance-tab-checks" className="maintenance-panel"><MaintenanceChecks lastCheck={status.lastCheck} onResult={setResult} onError={setError} /></div>}
    {tab === "sessions" && <div id="maintenance-panel-sessions" role="tabpanel" aria-labelledby="maintenance-tab-sessions" className="maintenance-panel"><MaintenanceSessions /></div>}
    {tab === "audit" && <div id="maintenance-panel-audit" role="tabpanel" aria-labelledby="maintenance-tab-audit" className="maintenance-panel"><MaintenanceAudit /></div>}

    {drawer.open === ABOUT && <Drawer kind="维护" label="关于备份">
      <DrawerHead title="关于备份" />
      <DrawerSection title="备份里有什么"><p>文章（含草稿和全部历史版本）、小记、全部图片原图、站点设置，以及登录账号信息。回收站里的内容也在。</p></DrawerSection>
      <DrawerSection title="存在哪里"><span className="command">{query.data?.root ?? initial.root}</span><p className="warn-text">与网站在同一块磁盘上，磁盘损坏会一起丢失。建议定期复制到别处：</p><span className="command">npm run backup:export -- {local}--id 备份编号 --to &quot;新目录&quot;</span></DrawerSection>
      <DrawerSection title="旧备份"><p className="maintenance-retention">{retention.data.candidates.length ? `可以清理 ${retention.data.candidates.length} 份，共 ${bytesLabel(retention.data.reclaimableBytes)}。不会自动删除，清理前会列出文件再确认。` : `${total} 份都在建议保留范围内。`}保留最近 7 份，以及每周、每月各一份代表。</p></DrawerSection>
      <DrawerSection title="怎么恢复"><p>在列表里点一份备份，按抽屉里的三步走：先核对，再生成恢复副本（在另一个目录里预览，不动现在的站点），确认没问题后在服务器上切换。</p></DrawerSection>
    </Drawer>}
    {openBackup && <Drawer kind="备份" label={`${openBackup.createdAt ? day(openBackup.createdAt) : "未完成"} 的备份`} steps={items.map(item => `backup:${item.id}`)}>
      <DrawerHead eyebrow={badge(openBackup)} title={openBackup.createdAt ? `${day(openBackup.createdAt)} 的备份` : "未完成的备份"} sub={openBackup.id} />
      {(error || notice || result || query.error) && <DrawerSection label="操作结果"><div className="drawer-feedback">{feedback}</div></DrawerSection>}
      <DrawerSection title="内容">
        <dl className="facts">
          <dt>包括</dt><dd>{openBackup.status === "complete" ? `${openBackup.articles} 篇文章 · ${openBackup.revisions} 个版本 · ${openBackup.media} 张图片 · 小记 · 设置 · 账号` : openBackup.warnings.join(" ")}</dd>
          <dt>大小</dt><dd className="mono">{bytesLabel(openBackup.bytes)}</dd>
          <dt>位置</dt><dd><span className="command">{query.data?.root ?? initial.root}</span></dd>
        </dl>
      </DrawerSection>
      {openBackup.status === "complete" ? <>
        <DrawerSection title="① 核对是否完好"><p>逐一校验文件，确认这份备份能用。只读，不改任何东西。</p><button className="btn btn-secondary btn-sm" disabled={busy} onClick={() => void run({ action: "verify", id: openBackup.id })}>{busy ? "正在核对…" : "核对是否完好"}</button></DrawerSection>
        <DrawerSection title="② 生成恢复副本"><p>把这份备份复制到一个新目录供你预览。<b>现在的站点不会有任何变化</b>；副本里的登录全部失效。</p><button className="btn btn-secondary btn-sm" disabled={busy} onClick={event => { returnFocus.current = event.currentTarget; setPending({ action: "restore", item: openBackup }); }}>生成恢复副本…</button></DrawerSection>
        <DrawerSection title="③ 在服务器上切换"><p>预览确认没问题后，在服务器上查看切换步骤（后台不能直接切换）：</p><span className="command">npm run restore:plan -- {local}--id 恢复副本编号</span></DrawerSection>
        <DrawerSection title="复制到别处"><p>备份和网站在同一块磁盘上，建议定期导出：</p><span className="command">npm run backup:export -- {local}--id {openBackup.id} --to &quot;新目录&quot;</span><button className="text-button" onClick={() => { void navigator.clipboard?.writeText(openBackup.id).then(() => setNotice(`已复制备份编号 ${openBackup.id}`), () => setNotice(openBackup.id)); }}>复制备份编号</button></DrawerSection>
      </> : <DrawerSection title="不能使用"><p>这份备份没有完成或已损坏，不能用来恢复。</p></DrawerSection>}
    </Drawer>}

    <Dialog.Root open={!!pending} onOpenChange={value => { if (!value && !busy) setPending(null); }}><Dialog.Portal><Dialog.Overlay className="dialog-overlay" /><Dialog.Content className="confirm-dialog" onCloseAutoFocus={event => { event.preventDefault(); returnFocus.current?.focus({ preventScroll: true }); }}>
      <Dialog.Title>{pending?.action === "restore" ? "生成恢复副本" : "立即备份"}</Dialog.Title>
      {pending?.action === "restore"
        ? <><Dialog.Description>把这份备份里的数据库、图片和配置复制到一个新的独立目录，供你预览。</Dialog.Description>
          <ul className="dialog-facts"><li><strong>不会</strong>覆盖或改动现在的站点。</li><li>副本里的登录会全部失效，预览时需要重新登录。</li><li>确认没问题后，切换要在服务器上另外操作。</li></ul>
          {pending.item.createdAt && <p className="publish-object"><strong>{day(pending.item.createdAt)} 的备份</strong><span className="mono">{pending.item.id}</span></p>}</>
        : <><Dialog.Description>保存数据库、全部图片和站点配置的完整副本，完成后自动核对一遍，确认无误才算成功。</Dialog.Description><ul className="dialog-facts"><li>不会删除已有的备份或图片。</li><li>备份期间上传新图片可能要稍等；正在写的内容不受影响。</li></ul></>}
      <p className="muted">副本包含私人草稿和登录凭证，请保护好存放目录。</p>
      <div className="dialog-actions"><Dialog.Close asChild><button className="btn btn-secondary" disabled={busy}>取消</button></Dialog.Close><button className="btn btn-primary" disabled={busy} onClick={() => { if (pending) void run(pending.action === "create" ? { action: "create" } : { action: "restore", id: pending.item.id }); }}>{busy ? "正在处理…" : pending?.action === "restore" ? "生成恢复副本" : "开始备份"}</button></div>
    </Dialog.Content></Dialog.Portal></Dialog.Root>
  </section>;
}

export type { SessionList };
