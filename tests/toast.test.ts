/// <reference types="vitest/globals" />
import { createToastStore, TOAST_MS } from "../src/lib/toast";

function fakeTimers() {
  let now = 0, next = 1;
  const pending = new Map<number, { at: number; callback: () => void }>();
  return {
    timers: {
      set: (callback: () => void, ms: number) => { const id = next++; pending.set(id, { at: now + ms, callback }); return id; },
      clear: (handle: unknown) => { pending.delete(handle as number); },
      now: () => now
    },
    advance(ms: number) {
      now += ms;
      for (const [id, item] of [...pending]) if (item.at <= now) { pending.delete(id); item.callback(); }
    }
  };
}

describe("提示条", () => {
  it("8 秒后自动消失", () => {
    const clock = fakeTimers(), store = createToastStore(clock.timers);
    store.show({ message: "已发布" });
    clock.advance(TOAST_MS - 1); expect(store.getState().toast?.message).toBe("已发布");
    clock.advance(1); expect(store.getState().toast).toBeNull();
  });
  it("一次只有一条，新的替换旧的并重新计时", () => {
    const clock = fakeTimers(), store = createToastStore(clock.timers);
    store.show({ message: "第一条" }); clock.advance(5000);
    store.show({ message: "第二条" }); clock.advance(5000);
    expect(store.getState().toast?.message).toBe("第二条");
    clock.advance(3000); expect(store.getState().toast).toBeNull();
  });
  it("悬停暂停倒计时，离开后继续剩下的时间", () => {
    const clock = fakeTimers(), store = createToastStore(clock.timers);
    store.show({ message: "暂停" }); clock.advance(3000);
    store.pause(); clock.advance(60000);
    expect(store.getState().toast?.message).toBe("暂停");
    store.resume(); clock.advance(TOAST_MS - 3000 - 1);
    expect(store.getState().toast).not.toBeNull();
    clock.advance(1); expect(store.getState().toast).toBeNull();
  });
  it("快到时间才悬停的，离开后至少再留 1.5 秒", () => {
    const clock = fakeTimers(), store = createToastStore(clock.timers);
    store.show({ message: "快到了" }); clock.advance(TOAST_MS - 100);
    store.pause(); store.resume(); clock.advance(1400);
    expect(store.getState().toast).not.toBeNull();
  });
  it("撤销成功后显示“已撤销”", async () => {
    const clock = fakeTimers(), store = createToastStore(clock.timers);
    const undo = vi.fn(async () => {});
    store.show({ message: "已移到回收站", undo });
    const running = store.undo();
    expect(store.getState().undoing).toBe(true);
    await running;
    expect(undo).toHaveBeenCalledTimes(1);
    expect(store.getState()).toMatchObject({ toast: { message: "已撤销", tone: "default" }, undoing: false });
  });
  it("撤销失败时说明原因，不会重复撤销", async () => {
    const clock = fakeTimers(), store = createToastStore(clock.timers);
    let calls = 0;
    store.show({ message: "已发布", undo: async () => { calls++; throw new Error("之后又有修改，不能撤销。"); } });
    await Promise.all([store.undo(), store.undo()]);
    expect(calls).toBe(1);
    expect(store.getState().toast).toMatchObject({ message: "之后又有修改，不能撤销。", tone: "error" });
  });
  it("撤销进行中不会因倒计时消失", async () => {
    const clock = fakeTimers(), store = createToastStore(clock.timers);
    let finish = () => {};
    store.show({ message: "已发布", undo: () => new Promise<void>(resolve => { finish = resolve; }) });
    const running = store.undo();
    clock.advance(TOAST_MS * 2);
    expect(store.getState().undoing).toBe(true);
    finish(); await running;
    expect(store.getState().toast?.message).toBe("已撤销");
  });
  it("按编号关闭时只关当前那一条", () => {
    const clock = fakeTimers(), store = createToastStore(clock.timers);
    const first = store.show({ message: "一" }); store.show({ message: "二" });
    store.dismiss(first); expect(store.getState().toast?.message).toBe("二");
    store.dismiss(); expect(store.getState().toast).toBeNull();
  });
  it("订阅者在变化时收到通知", () => {
    const clock = fakeTimers(), store = createToastStore(clock.timers);
    const listener = vi.fn();
    const stop = store.subscribe(listener);
    store.show({ message: "一" }); store.dismiss();
    expect(listener).toHaveBeenCalledTimes(2);
    stop(); store.show({ message: "二" });
    expect(listener).toHaveBeenCalledTimes(2);
  });
});
