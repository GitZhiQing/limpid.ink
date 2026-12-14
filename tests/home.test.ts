/// <reference types="vitest/globals" />
import { byDate, orderPinned, shownDate } from "../src/lib/home";

// Three articles whose two dates disagree: by update a, b, c; by first publication c, b, a.
const a = { id: "a", publishedAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-03-03T00:00:00.000Z" };
const b = { id: "b", publishedAt: "2026-01-02T00:00:00.000Z", updatedAt: "2026-03-02T00:00:00.000Z" };
const c = { id: "c", publishedAt: "2026-01-03T00:00:00.000Z", updatedAt: "2026-03-01T00:00:00.000Z" };
const ids = (items: { id: string }[]) => items.map(item => item.id);

describe("首页排序", () => {
  it("按更新时间或发布时间从新到旧，时间相同按编号", () => {
    expect(ids(byDate([c, a, b], "updated"))).toEqual(["a", "b", "c"]);
    expect(ids(byDate([a, b, c], "published"))).toEqual(["c", "b", "a"]);
    const twin = { ...a, id: "0" };
    expect(ids(byDate([a, twin], "updated"))).toEqual(["0", "a"]);
  });
  it("置顶自定义：按保存的顺序；之后新置顶的接在后面，取消置顶的跳过", () => {
    expect(ids(orderPinned([a, b, c], "custom", ["c", "a", "b"]))).toEqual(["c", "a", "b"]);
    // b was pinned after the order was saved; "gone" is no longer pinned.
    expect(ids(orderPinned([a, b, c], "custom", ["c", "gone", "a"]))).toEqual(["c", "a", "b"]);
    expect(ids(orderPinned([a, b, c], "custom", []))).toEqual(["a", "b", "c"]);
    // The saved order is kept but not used while another order is chosen.
    expect(ids(orderPinned([a, b, c], "published", ["a", "b", "c"]))).toEqual(["c", "b", "a"]);
  });
  it("列表显示排序用的日期；自定义时跟其余文章一样", () => {
    expect(shownDate("published", "updated")).toBe("published");
    expect(shownDate("custom", "published")).toBe("published");
    expect(shownDate("custom", "updated")).toBe("updated");
  });
});
