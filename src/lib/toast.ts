/* The admin's single toast (spec: redesign plan, "撤销代替确认").
   - One at a time: a new toast replaces the one showing.
   - Shown for 8 seconds; hovering or focusing it pauses the countdown, leaving resumes it.
   - An action that can be undone carries an `undo` callback; running it closes the toast first, and
     its result (success or a reason it could not be undone) shows as a follow-up toast.
   Framework-free so the timing rules can be tested without a browser. */

export const TOAST_MS = 8000;
export type ToastLink = { label: string; href: string; external?: boolean };
export type ToastAction = { label: string; run: () => void | Promise<void> };
export type ToastInput = { message: string; undo?: () => Promise<void>; link?: ToastLink; action?: ToastAction; tone?: "default" | "error" };
export type Toast = ToastInput & { id: number; tone: "default" | "error" };
export type ToastState = { toast: Toast | null; undoing: boolean };

type Timers = { set: (callback: () => void, ms: number) => unknown; clear: (handle: unknown) => void; now: () => number };
const browserTimers: Timers = { set: (callback, ms) => setTimeout(callback, ms), clear: handle => clearTimeout(handle as ReturnType<typeof setTimeout>), now: () => Date.now() };

export function createToastStore(timers: Timers = browserTimers) {
  let state: ToastState = { toast: null, undoing: false };
  let sequence = 0, handle: unknown = null, remaining = TOAST_MS, startedAt = 0, paused = false;
  const listeners = new Set<() => void>();
  const emit = (next: ToastState) => { state = next; for (const listener of listeners) listener(); };
  const stop = () => { if (handle !== null) timers.clear(handle); handle = null; };
  const run = () => {
    stop(); startedAt = timers.now();
    const id = state.toast?.id;
    handle = timers.set(() => { if (state.toast?.id === id) dismiss(); }, remaining);
  };
  function show(input: ToastInput) {
    stop(); remaining = TOAST_MS; paused = false;
    emit({ toast: { ...input, tone: input.tone ?? "default", id: ++sequence }, undoing: false });
    run();
    return sequence;
  }
  function dismiss(id?: number) {
    if (id !== undefined && state.toast?.id !== id) return;
    stop(); emit({ toast: null, undoing: false });
  }
  function pause() {
    if (!state.toast || paused) return;
    paused = true; stop(); remaining = Math.max(0, remaining - (timers.now() - startedAt));
  }
  function resume() {
    if (!state.toast || !paused) return;
    paused = false; remaining = Math.max(remaining, 1500); run();
  }
  async function undo() {
    const current = state.toast;
    if (!current?.undo || state.undoing) return;
    stop(); emit({ toast: current, undoing: true });
    try {
      await current.undo();
      if (state.toast?.id === current.id) show({ message: "已撤销" });
    } catch (error) {
      if (state.toast?.id === current.id) show({ message: error instanceof Error ? error.message : "没能撤销。", tone: "error" });
    }
  }
  return {
    show, dismiss, pause, resume, undo,
    getState: () => state,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; }
  };
}
export type ToastStore = ReturnType<typeof createToastStore>;
