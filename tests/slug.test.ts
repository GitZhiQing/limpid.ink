/// <reference types="vitest/globals" />
import { normalizeSlug, sameKey, slugFromTitle, slugKeepingAll, slugLatinOnly, suggestSlug, uniqueSlug, SLUG_LIMIT, SLUG_PATTERN } from "../src/lib/slug";
import { slugSchema } from "../src/lib/content";

// The table in the redesign plan (5.7). Changing the stop words or the limits shows up here.
const titles: [string, string][] = [
  ["把博客放回一个 SQLite 文件里：为什么我不再用托管 CMS", "bo-ke-fang-hui-sqlite-wen-jian-li"],
  ["关于在中文环境下实现拼音网址的一些思考与实践", "zhong-wen-huan-jing-xia-shi-xian-pin-yin"],
  ["2026 年终总结：这一年我读过的书、走过的路和写下的字", "2026-nian-zhong-zong-jie"],
  ["用 Next.js 16 和 SQLite 从零搭一个自己的博客后台", "nextjs-16-sqlite-ling-da-bo-ke-hou-tai"],
  ["看了《机动战士高达 闪光的哈萨维》之后的一点感想", "kan-le-ji-dong-zhan-shi-gao-da-shan-guang"],
  ["一个人写字，用不上工作流、权限组和插件市场，也用不上任何需要另外部署的服务", "ren-xie-zi-bu-shang-gong-zuo-liu-quan-xian"],
  ["周末终于可以放心逃离电话，大睡一场", "zhou-mo-fang-xin-tao-li-dian-hua-da-shui"],
  ["从 WordPress 迁移到自建博客的全过程（附脚本）", "wordpress-qian-yi-dao-zi-jian-bo-ke-quan"],
  ["字体是文字的衣服", "zi-ti-wen-zi-yi-fu"],
  ["银行卡长大了吗", "yin-hang-ka-zhang-da"],
  ["C++ 与 C# 的比较", "cpp-csharp-bi-jiao"],
  ["重新开始写博客", "chong-xin-kai-shi-xie-bo-ke"],
  ["Docker 部署踩坑记录", "docker-bu-shu-cai-keng-ji-lu"],
  ["为什么", "wei-shen-me"],
  ["我的 2026", "wo-de-2026"]
];

describe("文章标题生成网址", () => {
  it.each(titles)("%s", (title, expected) => {
    const slug = slugFromTitle(title);
    expect(slug).toBe(expected);
    expect(slugSchema.safeParse(slug).success).toBe(true);
    expect(slug.length).toBeLessThanOrEqual(SLUG_LIMIT.chars);
  });
  it("说明做了哪些取舍", () => {
    expect(suggestSlug("把博客放回一个 SQLite 文件里：为什么我不再用托管 CMS")).toEqual({ slug: "bo-ke-fang-hui-sqlite-wen-jian-li", subtitle: "为什么我不再用托管 CMS", dropped: ["把", "一个"], cutAfter: null });
    expect(suggestSlug("关于在中文环境下实现拼音网址的一些思考与实践").cutAfter).toBe("拼音");
    expect(suggestSlug("重新开始写博客")).toEqual({ slug: "chong-xin-kai-shi-xie-bo-ke", subtitle: null, dropped: [], cutAfter: null });
  });
  it("主标题太短时用全文；去掉虚词后不足两个词时保留虚词", () => {
    expect(slugFromTitle("记：一次搬家")).toBe("ji-ban-jia");
    expect(slugFromTitle("我的书")).toBe("wo-de-shu");
  });
  it("没有字母、数字或汉字时为空", () => {
    for (const title of ["", "   ", "！？……", "🙂🙂"]) expect(slugFromTitle(title)).toBe("");
  });
  it("全角字母数字按半角处理", () => {
    expect(slugFromTitle("ＳＱＬｉｔｅ 备份")).toBe("sqlite-bei-fen");
  });
  it("超长英文标题按词截断，不留半个词", () => {
    const slug = slugFromTitle("A very long English title that keeps going and going well past any reasonable length for an address");
    expect(slug.length).toBeLessThanOrEqual(SLUG_LIMIT.chars);
    expect(slug.split("-").length).toBeLessThanOrEqual(SLUG_LIMIT.syllables);
    expect(slug).toBe("a-very-long-english-title-that-keeps-going-and");
  });
});

describe("备选网址", () => {
  it("保留虚词与只用英文", () => {
    expect(slugKeepingAll("字体是文字的衣服")).toBe("zi-ti-shi-wen-zi-de-yi-fu");
    expect(slugLatinOnly("用 Next.js 16 和 SQLite 从零搭一个自己的博客后台")).toBe("nextjs-16-sqlite");
    expect(slugLatinOnly("我的 2026")).toBe("2026");
    expect(slugLatinOnly("字体是文字的衣服")).toBe("");
    expect(slugLatinOnly("C 语言")).toBe("");
  });
});

describe("手写网址与重名", () => {
  it("转小写，其余字符变成单个连字符", () => {
    expect(normalizeSlug("  Hello, World!! ")).toBe("hello-world");
    expect(normalizeSlug("ａｂｃ＿１２３")).toBe("abc-123");
    expect(normalizeSlug("--a--b--")).toBe("a-b");
    expect(normalizeSlug("中文")).toBe("");
    expect(SLUG_PATTERN.test(normalizeSlug("Mixed_Case.Name"))).toBe(true);
  });
  it("重名时依次加 -2、-3", () => {
    const taken = new Set(["notes", "notes-2"]);
    expect(uniqueSlug("notes", value => taken.has(value))).toBe("notes-3");
    expect(uniqueSlug("fresh", value => taken.has(value))).toBe("fresh");
    expect(uniqueSlug("", () => true)).toBe("");
    const long = "a".repeat(100);
    const next = uniqueSlug(long, value => value === long);
    expect(next.length).toBeLessThanOrEqual(100); expect(next.endsWith("-2")).toBe(true);
  });
});

describe("实际上相同的名称", () => {
  it("忽略大小写、全半角、空格和常见分隔符", () => {
    expect(sameKey("Markdown")).toBe(sameKey("mark down"));
    expect(sameKey("Next.js")).toBe(sameKey("nextjs"));
    expect(sameKey("ＳＱＬｉｔｅ")).toBe(sameKey("sqlite"));
    expect(sameKey("自托管")).toBe(sameKey("自 托管"));
    expect(sameKey("备份")).not.toBe(sameKey("备注"));
  });
});
