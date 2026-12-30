"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { settingsSchema, type SettingsData } from "@/lib/management";
import type { AgentKeyItem } from "@/lib/agent";
import type { HomeOrder, HomePinned as Pinned } from "@/lib/home";
import { canLeaveEditor } from "@/lib/editor-navigation";
import { Card, FilterChips, FormField, PageHeading } from "./admin-page";
import { HomePinned } from "./home-pinned";
import { LineBreakOptions } from "./line-break-options";
import { DataManagement } from "./data-management";
import { AgentSkillsAccess } from "./agent-skills-access";
import { useSettingsAutosave, type SettingsPatch } from "./use-settings-autosave";
import { PageTabs } from "./shell/page-tabs";
import { settingsSections } from "./shell/navigation";

/** Site details, writing preferences, agent access and backups. Every control saves itself. */

export type SettingsWorkspaceSection = "site" | "writing" | "agent" | "backup";

const homeOrders: { value: HomeOrder; label: string }[] = [{ value: "updated", label: "更新时间" }, { value: "published", label: "发布时间" }];
const legacyAnchors: Record<string, string> = {
  "#writing": "/admin/settings/writing#writing",
  "#home": "/admin/settings/writing#home",
  "#data": "/admin/settings/backup#data",
  "#agent-skills": "/admin/settings/agent#agent-skills",
  "#about": "/admin/posts/about"
};

type Field = "title" | "description" | "homeRecentCount";
const length = (text: string) => [...text].length;

export function SettingsWorkspace({ section, initial, pinned, origin, agentKeys }: {
  section: SettingsWorkspaceSection; initial: SettingsData; pinned: Pinned[]; origin: string; agentKeys: AgentKeyItem[];
}) {
  const queryClient = useQueryClient();
  const router = useRouter();
  const auto = useSettingsAutosave(initial);
  const { values } = auto;
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<Field, string>>>({});
  const [countText, setCountText] = useState(String(initial.values.homeRecentCount));
  const [showAgentAccess, setShowAgentAccess] = useState(initial.values.agentSkills || agentKeys.length > 0);

  useEffect(() => { queryClient.setQueryData(["site-settings"], auto.saved); }, [auto.saved, queryClient]);
  useEffect(() => { if (auto.saved.values.agentSkills) setShowAgentAccess(true); }, [auto.saved.values.agentSkills]);

  // Old settings links might still contain one of the old hash anchors. Send them to the new section.
  useEffect(() => {
    if (section !== "site") return;
    const follow = async () => {
      const target = legacyAnchors[location.hash];
      if (!target) return;
      if (target === "/admin/posts/about" && !await canLeaveEditor()) {
        window.history.replaceState(null, "", location.pathname + location.search);
        return;
      }
      router.replace(target);
    };
    void follow();
    window.addEventListener("hashchange", follow);
    return () => window.removeEventListener("hashchange", follow);
  }, [router, section]);

  function fieldError(name: Field, message?: string) {
    setFieldErrors(current => {
      const next = { ...current };
      if (message) next[name] = message;
      else delete next[name];
      return next;
    });
  }

  function changeText(name: "title" | "description", raw: string) {
    auto.setLocal({ [name]: raw } as SettingsPatch);
    const parsed = settingsSchema.shape[name].safeParse(raw);
    if (!parsed.success) {
      auto.discard(name);
      fieldError(name, parsed.error.issues[0]?.message ?? "请检查输入。");
      return;
    }
    fieldError(name);
    auto.queue({ [name]: parsed.data } as SettingsPatch);
  }

  function changeCount(raw: string) {
    setCountText(raw);
    const number = /^\d+$/.test(raw) ? Number(raw) : NaN;
    if (!Number.isInteger(number) || number < 1 || number > 30) {
      auto.discard("homeRecentCount");
      fieldError("homeRecentCount", "文章数量应为 1 到 30 的整数。");
      return;
    }
    fieldError("homeRecentCount");
    auto.setLocal({ homeRecentCount: number });
    auto.queue({ homeRecentCount: number });
  }

  function changeImmediate(patch: SettingsPatch) {
    auto.setLocal(patch);
    auto.queue(patch, true);
  }

  async function navigate(href: string) {
    await auto.flush();
    router.push(href);
  }

  const hasFieldErrors = Object.keys(fieldErrors).length > 0;
  const status = hasFieldErrors ? "请修正标出的内容" : auto.state === "saving" ? "正在保存…" : auto.state === "error" ? "有设置未保存" : auto.state === "saved" ? "已保存" : "改动会自动保存";
  const statusState = hasFieldErrors || auto.state === "error" ? "error" : auto.state === "saved" ? "saved" : auto.state === "saving" ? "saving" : "idle";
  const characters = length(values.description);
  const titleDescribedBy = fieldErrors.title ? "settings-title-error" : undefined;
  const descriptionDescribedBy = ["settings-description-help", fieldErrors.description && "settings-description-error"].filter(Boolean).join(" ");
  const tabs = settingsSections.map(item => ({ href: item.href, label: item.label, current: item.key === section }));
  const saveState = section === "backup" ? undefined : <span className="settings-save-state" data-state={statusState} role="status" aria-live="polite">{status}</span>;

  return <section className="lk-page lk-settings">
    <PageHeading title="设置" summary={saveState} />
    <PageTabs label="设置分段" tabs={tabs} onNavigate={navigate} />
      <div className="lk-settings-body">
        <div className="settings-form">
          {auto.error && <div className="management-error settings-save-error" role="alert">
            <p>{auto.error.message}</p>
            {auto.error.retry && <button type="button" className="text-button" onClick={auto.retry}>重试</button>}
            <button type="button" className="text-button" onClick={() => void auto.reload()}>重新加载</button>
          </div>}

          {section === "site" && <>
            <Card title="基本信息">
              <div className="settings-fields">
                <FormField label="站名" htmlFor="settings-title" error={fieldErrors.title}>
                  <input id="settings-title" value={values.title} maxLength={40} onChange={event => changeText("title", event.target.value)} onBlur={() => void auto.flush()}
                    aria-invalid={!!fieldErrors.title || undefined} aria-describedby={titleDescribedBy} />
                </FormField>
                <FormField label="站点描述" htmlFor="settings-description" error={fieldErrors.description}
                  help={`页面上看不到，用于搜索结果和 RSS。${characters > 80 ? `现在 ${characters} 字，搜索结果通常只显示前 80 字左右。` : ""}`}>
                  <textarea id="settings-description" rows={3} value={values.description} maxLength={200} onChange={event => changeText("description", event.target.value)} onBlur={() => void auto.flush()}
                    aria-invalid={!!fieldErrors.description || undefined} aria-describedby={descriptionDescribedBy} />
                </FormField>
              </div>
            </Card>
            <Card title="互动与访问">
              <div className="settings-fields">
                <label id="comments" className="lk-break-options">
                  <span>全站评论<small id="comments-help">访客可在已发布文章下评论；关闭后保留已有评论和单篇设置。</small></span>
                  <input type="checkbox" role="switch" className="lk-switch" aria-label="全站评论" aria-describedby="comments-help"
                    checked={values.commentsEnabled} onChange={event => changeImmediate({ commentsEnabled: event.target.checked })} />
                </label>
                <label id="views" className="lk-break-options">
                  <span>网站访问统计<small id="views-help">只统计公开页面，不识别读者；关闭后保留历史数据。</small></span>
                  <input type="checkbox" role="switch" className="lk-switch" aria-label="网站访问统计" aria-describedby="views-help"
                    checked={values.pageViews} onChange={event => changeImmediate({ pageViews: event.target.checked })} />
                </label>
              </div>
            </Card>
          </>}

          {section === "writing" && <>
            <Card title="写作">
              <div className="settings-fields">
                <div id="writing"><LineBreakOptions value={values.lineBreaks} onChange={value => changeImmediate({ lineBreaks: value })} disabled={false} /></div>
              </div>
            </Card>
            <Card title="首页" id="home">
              <div className="settings-fields">
                {/* How the rest are ordered and how many, read as one line: "按 [更新时间|发布时间] 列出 [5] 篇". */}
                <div className="settings-field" role="group" aria-labelledby="settings-rest-label">
                  <span className="settings-label" id="settings-rest-label">其余文章</span>
                  <div className="settings-inline">
                    <span aria-hidden="true">按</span>
                    <FilterChips<HomeOrder> label="文章排序" value={values.homeOrder} options={homeOrders} onChange={value => changeImmediate({ homeOrder: value })} />
                    <span aria-hidden="true">从新到旧，列</span>
                    <label className="sr-only" htmlFor="settings-homeRecentCount">文章数量</label>
                    <input id="settings-homeRecentCount" className="w-num" type="number" min={1} max={30} value={countText}
                      onChange={event => changeCount(event.target.value)} onBlur={() => { if (!fieldErrors.homeRecentCount) setCountText(String(auto.values.homeRecentCount)); void auto.flush(); }}
                      aria-invalid={!!fieldErrors.homeRecentCount || undefined} aria-describedby={fieldErrors.homeRecentCount ? "settings-homeRecentCount-error" : undefined} />
                    <span aria-hidden="true">篇</span>
                  </div>
                  {fieldErrors.homeRecentCount && <p className="form-error" id="settings-homeRecentCount-error">{fieldErrors.homeRecentCount}</p>}
                </div>
                <div className="settings-field" role="group" aria-labelledby="settings-pinned-label">
                  <span className="settings-label" id="settings-pinned-label">置顶文章</span>
                  <HomePinned items={pinned} order={values.homePinnedOrder} ids={values.homePinnedIds} rest={values.homeOrder}
                    onChange={patch => changeImmediate(patch)} />
                </div>
              </div>
            </Card>
          </>}

          {section === "agent" && <Card title="Agent Skills" id="agent-skills">
            <div className="settings-fields">
              <label className="lk-break-options">
                <span>允许 Agent 访问<small id="agent-skills-help">开启后，Agent 可凭密钥读取公开文章、小记和关于页。关闭会暂停全部密钥，重新开启后恢复；草稿、私密小记、评论和后台数据始终不提供。</small></span>
                <input type="checkbox" role="switch" className="lk-switch" aria-label="允许 Agent 访问" aria-describedby="agent-skills-help"
                  checked={values.agentSkills} onChange={event => changeImmediate({ agentSkills: event.target.checked })} />
              </label>
            </div>
            {showAgentAccess && <AgentSkillsAccess enabled={auto.saved.values.agentSkills} origin={origin} initialKeys={agentKeys} />}
          </Card>}

          {section === "backup" && <DataManagement beforeBackup={auto.flush} />}
        </div>
      </div>
    </section>;
}
