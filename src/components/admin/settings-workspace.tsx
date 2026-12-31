"use client";

import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { settingsSchema, type SettingsData } from "@/lib/management";
import type { AgentKeyItem } from "@/lib/agent";
import type { AccountData } from "@/lib/account";
import type { HomeOrder, HomePinned as Pinned } from "@/lib/home";
import { Card, FilterChips, FormField, PageHeading } from "./admin-page";
import { AccountWorkspace } from "./account-workspace";
import { HomePinned } from "./home-pinned";
import { LineBreakOptions } from "./line-break-options";
import { DataManagement } from "./data-management";
import { AgentSkillsAccess } from "./agent-skills-access";
import { useSettingsAutosave, type SettingsPatch } from "./use-settings-autosave";
import { SettingsToc } from "./settings-toc";
import { useToast } from "./ui/toast";

/** All settings on one page, with an anchor table of contents. Every control saves itself. */

const homeOrders: { value: HomeOrder; label: string }[] = [{ value: "updated", label: "更新时间" }, { value: "published", label: "发布时间" }];

type Field = "title" | "description" | "homeRecentCount";
const length = (text: string) => [...text].length;

export function SettingsWorkspace({ initial, pinned, origin, agentKeys, account }: {
  initial: SettingsData; pinned: Pinned[]; origin: string; agentKeys: AgentKeyItem[]; account: AccountData;
}) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const auto = useSettingsAutosave(initial);
  const savedState = useRef(auto.state);
  const { values } = auto;
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<Field, string>>>({});
  const [countText, setCountText] = useState(String(initial.values.homeRecentCount));
  const [showAgentAccess, setShowAgentAccess] = useState(initial.values.agentSkills || agentKeys.length > 0);

  useEffect(() => { queryClient.setQueryData(["site-settings"], auto.saved); }, [auto.saved, queryClient]);
  useEffect(() => { if (auto.saved.values.agentSkills) setShowAgentAccess(true); }, [auto.saved.values.agentSkills]);

  useEffect(() => {
    if (auto.state === savedState.current) return;
    savedState.current = auto.state;
    if (auto.state === "saved") toast.show({ message: "设置已保存" });
    if (auto.state === "error" && auto.error) {
      toast.show({ message: `设置未保存：${auto.error.message}`, tone: "error", link: auto.error.retry ? undefined : { label: "重新加载", href: `/admin/settings${location.hash}` } });
    }
  }, [auto.state, auto.error, toast]);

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

  const characters = length(values.description);
  const titleDescribedBy = fieldErrors.title ? "settings-title-error" : undefined;
  const descriptionDescribedBy = ["settings-description-help", fieldErrors.description && "settings-description-error"].filter(Boolean).join(" ");
  return <section className="lk-page lk-settings">
    <div className="lk-settings-layout">
      <aside className="lk-settings-side">
        <PageHeading title="设置" />
        <SettingsToc />
      </aside>
      <div className="lk-settings-content settings-form">
        <section id="settings-site" className="lk-settings-group" aria-labelledby="settings-site-title">
          <h2 id="settings-site-title" className="lk-settings-group-title">站点</h2>
          <Card>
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
          <Card>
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
        </section>

        <section id="settings-writing" className="lk-settings-group" aria-labelledby="settings-writing-title">
          <h2 id="settings-writing-title" className="lk-settings-group-title">写作与首页</h2>
          <Card>
            <div className="settings-fields">
              <div id="writing"><LineBreakOptions value={values.lineBreaks} onChange={value => changeImmediate({ lineBreaks: value })} disabled={false} /></div>
            </div>
          </Card>
          <Card id="home">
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
        </section>

        <section id="settings-agent" className="lk-settings-group" aria-labelledby="settings-agent-title">
          <h2 id="settings-agent-title" className="lk-settings-group-title">Agent Skills</h2>
          <Card id="agent-skills">
            <div className="settings-fields">
              <label className="lk-break-options">
                <span>允许 Agent 访问<small id="agent-skills-help">开启后，Agent 可凭密钥读取公开文章、小记和关于页。关闭会暂停全部密钥，重新开启后恢复；草稿、私密小记、评论和后台数据始终不提供。</small></span>
                <input type="checkbox" role="switch" className="lk-switch" aria-label="允许 Agent 访问" aria-describedby="agent-skills-help"
                  checked={values.agentSkills} onChange={event => changeImmediate({ agentSkills: event.target.checked })} />
              </label>
            </div>
            {showAgentAccess && <AgentSkillsAccess enabled={auto.saved.values.agentSkills} origin={origin} initialKeys={agentKeys} />}
          </Card>
        </section>

        <section id="settings-backup" className="lk-settings-group" aria-labelledby="settings-backup-title">
          <h2 id="settings-backup-title" className="lk-settings-group-title">备份与导出</h2>
          <DataManagement beforeBackup={auto.flush} />
        </section>

        <section id="settings-account" className="lk-settings-group" aria-labelledby="settings-account-title">
          <h2 id="settings-account-title" className="lk-settings-group-title">账号与安全</h2>
          <AccountWorkspace initial={account} />
        </section>
      </div>
    </div>
  </section>;
}
