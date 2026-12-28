"use client";

import { useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { agentEndpoint, agentInstallPrompt, type AgentKeyItem, type CreatedAgentKey } from "@/lib/agent";
import { apiRequest } from "@/lib/api-client";
import { fullDateTime } from "@/lib/date-format";

type CopyStatus = { target: "key" | "prompt"; ok: boolean } | null;
const message = (failure: unknown, fallback: string) => failure instanceof Error ? failure.message : fallback;

/** Key management, the integration address and the install prompt. A new secret lives only in this
    component's state until the author says they saved it; reads never bring it back. */
export function AgentSkillsAccess({ enabled, origin, initialKeys }: { enabled: boolean; origin: string; initialKeys: AgentKeyItem[] }) {
  const [keys, setKeys] = useState(initialKeys);
  const [name, setName] = useState("");
  const [created, setCreated] = useState<CreatedAgentKey | null>(null);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");
  const [copyStatus, setCopyStatus] = useState<CopyStatus>(null);
  const [pending, setPending] = useState<AgentKeyItem | null>(null);
  const [revoking, setRevoking] = useState(false);
  const [dialogError, setDialogError] = useState("");
  const nameInput = useRef<HTMLInputElement | null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);

  async function createKey() {
    const label = name.trim();
    if (!label || creating) return;
    setCreating(true); setError(""); setCopyStatus(null);
    try {
      const result = await apiRequest<CreatedAgentKey>("/api/admin/agent-keys", { method: "POST", body: JSON.stringify({ name: label }) });
      setKeys(current => [result.item, ...current]);
      setCreated(result);
      setName("");
    } catch (failure) { setError(message(failure, "密钥未创建，请重试。")); }
    finally { setCreating(false); }
  }

  async function revokeKey() {
    if (!pending || revoking) return;
    setRevoking(true); setDialogError("");
    try {
      await apiRequest(`/api/admin/agent-keys/${encodeURIComponent(pending.id)}`, { method: "DELETE", body: "{}" });
      setKeys(current => current.filter(key => key.id !== pending.id));
      if (created?.item.id === pending.id) setCreated(null);
      setPending(null);
    } catch (failure) { setDialogError(message(failure, "密钥未撤销，请重试。")); }
    finally { setRevoking(false); }
  }

  async function copy(text: string, target: "key" | "prompt") {
    setCopyStatus(null);
    try {
      if (!navigator.clipboard) throw new Error("clipboard unavailable");
      await navigator.clipboard.writeText(text);
      setCopyStatus({ target, ok: true });
    } catch { setCopyStatus({ target, ok: false }); }
  }

  function dismissCreated() {
    setCreated(null); setCopyStatus(null);
    requestAnimationFrame(() => nameInput.current?.focus());
  }

  const keyList = keys.length > 0 && <ul className="agent-key-list">
    {keys.map(key => <li key={key.id}>
      <div className="agent-key-name"><strong>{key.name}</strong><code>{key.hint}</code></div>
      <time dateTime={key.createdAt}>{fullDateTime(key.createdAt)}</time>
      <button type="button" className="btn-row danger" disabled={revoking}
        aria-label={`撤销密钥 ${key.name}`} onClick={event => { trigger.current = event.currentTarget; setDialogError(""); setPending(key); }}>撤销</button>
    </li>)}
  </ul>;

  return <section className="agent-access" aria-label="Agent Skills 接入">
    {enabled ? <>
      <div className="agent-block">
        <h3>接口地址</h3>
        <code className="agent-endpoint">{agentEndpoint(origin)}</code>
        <p className="settings-help">请求使用 GET，并在 Authorization: Bearer 请求头里带上密钥。网址本身不能读写任何内容。</p>
      </div>
      <div className="agent-block">
        <h3>密钥</h3>
        <p className="settings-help">密钥只在这一个页面显示一次，离开或刷新后无法找回；需要更换时请撤销后重新创建。API 请求不会回写使用时间。</p>
        {created ? <div className="agent-new-key">
          <p><strong>{created.item.name}</strong> 的密钥只显示这一次，请立即复制并妥善保存。</p>
          <code className="agent-secret">{created.key}</code>
          <div className="agent-actions">
            <button type="button" className="btn btn-primary btn-sm" autoFocus onClick={() => void copy(created.key, "key")}>{copyStatus?.target === "key" && copyStatus.ok ? "已复制" : "复制密钥"}</button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={dismissCreated}>我已保存</button>
          </div>
          {copyStatus?.target === "key" && !copyStatus.ok && <p className="form-error" role="alert">复制失败，请手动选中上面的密钥。</p>}
        </div> : <>
          <label className="agent-key-label" htmlFor="agent-key-name">密钥名称</label>
          <div className="agent-key-create">
            <input ref={nameInput} id="agent-key-name" value={name} maxLength={60} placeholder="例如：Claude Code"
              disabled={creating} autoComplete="off" onChange={event => setName(event.target.value)}
              onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); void createKey(); } }} />
            <button type="button" className="btn btn-secondary" disabled={creating || !name.trim()} onClick={() => void createKey()}>{creating ? "正在创建…" : "创建密钥"}</button>
          </div>
          {error && <p className="form-error" role="alert">{error}</p>}
        </>}
        {keyList || (!created && <p className="settings-help">还没有密钥。</p>)}
      </div>
      <div className="agent-block">
        <h3>安装提示词</h3>
        <p className="settings-help">把下面这段发给 Agent。它不包含密钥，会先向你索取，再自己决定怎么保存。</p>
        <pre className="agent-prompt">{agentInstallPrompt(origin)}</pre>
        <div className="agent-actions">
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void copy(agentInstallPrompt(origin), "prompt")}>{copyStatus?.target === "prompt" && copyStatus.ok ? "已复制" : "复制安装提示词"}</button>
        </div>
        {copyStatus?.target === "prompt" && !copyStatus.ok && <p className="form-error" role="alert">复制失败，请手动选中上面的提示词。</p>}
      </div>
    </> : <div className="agent-block">
      <h3>已关闭</h3>
      <p className="settings-help">接口和安装提示词当前不可用，密钥暂停使用；重新开启后恢复。不再需要的密钥也可以在这里提前撤销。</p>
      {keyList}
    </div>}

    <Dialog.Root open={!!pending} onOpenChange={value => { if (!value && !revoking) { setPending(null); setDialogError(""); } }}>
      <Dialog.Portal>
        <Dialog.Overlay className="dialog-overlay" />
        <Dialog.Content className="confirm-dialog" onCloseAutoFocus={event => { event.preventDefault(); trigger.current?.focus(); }}>
          <Dialog.Title>撤销这个密钥？</Dialog.Title>
          <Dialog.Description>{pending ? `“${pending.name}”（${pending.hint}）会立即失效，使用它的 Agent 之后将无法读取内容。密钥无法恢复。` : ""}</Dialog.Description>
          {dialogError && <p className="error" role="alert">{dialogError}</p>}
          <div className="dialog-actions">
            <Dialog.Close asChild><button type="button" className="btn btn-secondary" disabled={revoking}>取消</button></Dialog.Close>
            <button type="button" className="btn btn-danger" disabled={revoking} onClick={() => void revokeKey()}>{revoking ? "正在撤销…" : "确认撤销"}</button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  </section>;
}
