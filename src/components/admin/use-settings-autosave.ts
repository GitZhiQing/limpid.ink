"use client";

import { useEffect, useRef, useState } from "react";
import { ApiError, apiRequest } from "@/lib/api-client";
import type { SettingsData, SettingsValues } from "@/lib/management";

export type SettingsPatch = Partial<Omit<SettingsValues, "aboutMarkdown">>;
export type SettingsSaveState = "idle" | "saving" | "saved" | "error";
export type SettingsSaveError = { message: string; retry: boolean };

/* Settings are patched field by field instead of being submitted as one form. Requests are serialized
   so a later change uses the version returned by the previous save; changes made while one is in
   flight are coalesced. Text fields queue immediately and are sent after a short pause, on blur, or
   when the page is left. The server still checks the version, so another tab's save is not silently
   overwritten: the error offers a reload instead of a second save button. */
export function useSettingsAutosave(initial: SettingsData) {
  const [values, setValues] = useState(initial.values);
  const valuesRef = useRef(initial.values);
  const [saved, setSaved] = useState(initial);
  const versionRef = useRef(initial.version);
  const pendingRef = useRef<SettingsPatch>({});
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sendingRef = useRef(false);
  const blockedRef = useRef(false);
  const mountedRef = useRef(false);
  const waitersRef = useRef<Array<() => void>>([]);
  const [state, setState] = useState<SettingsSaveState>("idle");
  const [error, setError] = useState<SettingsSaveError | null>(null);

  function clearTimer() {
    if (timerRef.current !== null) { clearTimeout(timerRef.current); timerRef.current = null; }
  }
  function settle() {
    const waiters = waitersRef.current;
    waitersRef.current = [];
    for (const resolve of waiters) resolve();
  }
  function idle() {
    return !sendingRef.current && Object.keys(pendingRef.current).length === 0;
  }

  async function send() {
    if (sendingRef.current || blockedRef.current || idle()) { if (idle()) settle(); return; }
    sendingRef.current = true;
    let failed = false;
    try {
      while (Object.keys(pendingRef.current).length && !blockedRef.current) {
        clearTimer();
        const patch = pendingRef.current;
        pendingRef.current = {};
        if (mountedRef.current) { setState("saving"); setError(null); }
        try {
          const result = await apiRequest<SettingsData>("/api/admin/settings", {
            method: "PUT",
            body: JSON.stringify({ values: patch, expectedVersion: versionRef.current }),
            keepalive: true
          });
          versionRef.current = result.version;
          if (mountedRef.current) setSaved(result);
        } catch (failure) {
          pendingRef.current = { ...patch, ...pendingRef.current };
          failed = true;
          const conflict = failure instanceof ApiError && failure.status === 409;
          if (conflict) blockedRef.current = true;
          if (mountedRef.current) {
            setState("error");
            setError({ message: failure instanceof Error ? failure.message : "设置未保存，请重试。", retry: !conflict });
          }
          break;
        }
      }
      if (!failed && Object.keys(pendingRef.current).length === 0 && mountedRef.current) { setState("saved"); setError(null); }
    } finally {
      sendingRef.current = false;
      settle();
    }
  }

  /** Wait until queued changes have been sent (successfully or not). Used before creating a backup. */
  function flush() {
    clearTimer();
    if (!blockedRef.current && Object.keys(pendingRef.current).length) void send();
    if (idle() || blockedRef.current) return Promise.resolve();
    return new Promise<void>(resolve => waitersRef.current.push(resolve));
  }

  function setLocal(patch: SettingsPatch) {
    const next = { ...valuesRef.current, ...patch };
    valuesRef.current = next;
    setValues(next);
  }

  /** Queue this field's latest value. Invalid values are discarded by the caller before this runs. */
  function queue(patch: SettingsPatch, immediate = false) {
    pendingRef.current = { ...pendingRef.current, ...patch };
    if (blockedRef.current) return;
    clearTimer();
    setState("saving");
    setError(null);
    if (immediate) void flush();
    else timerRef.current = setTimeout(() => { timerRef.current = null; void flush(); }, 500);
  }

  /** Remove a field whose local value is currently invalid, so the last valid value stays saved. */
  function discard(name: keyof SettingsPatch) {
    delete pendingRef.current[name];
    if (!Object.keys(pendingRef.current).length && !sendingRef.current) {
      clearTimer();
      if (mountedRef.current) setState("idle");
    }
  }

  function retry() {
    if (blockedRef.current) return;
    setError(null);
    void send();
  }

  async function reload() {
    clearTimer();
    pendingRef.current = {};
    blockedRef.current = false;
    setError(null);
    try {
      const result = await apiRequest<SettingsData>("/api/admin/settings");
      versionRef.current = result.version;
      valuesRef.current = result.values;
      setValues(result.values);
      setSaved(result);
      setState("idle");
    } catch (failure) {
      setState("error");
      setError({ message: failure instanceof Error ? failure.message : "设置加载失败，请重试。", retry: false });
    } finally {
      settle();
    }
  }

  useEffect(() => {
    mountedRef.current = true;
    const leave = () => { if (!blockedRef.current && Object.keys(pendingRef.current).length) void flush(); };
    window.addEventListener("pagehide", leave);
    return () => {
      mountedRef.current = false;
      window.removeEventListener("pagehide", leave);
      leave();
    };
  }, []);

  return { values, saved, state, error, setLocal, queue, discard, flush, retry, reload };
}
