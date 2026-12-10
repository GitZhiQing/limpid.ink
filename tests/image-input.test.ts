/// <reference types="vitest/globals" />
import { asBlock, galleryColumns, imagesMarkdown } from "../src/lib/media";
import { imageFiles, pastedImages, uploadName } from "../src/lib/media-upload";

// A DataTransfer stand-in with just what the paste and drop helpers read.
function transfer(files: File[], text = "") {
  return {
    files: Object.assign([...files], { item: (index: number) => files[index] ?? null }),
    items: files.map(file => ({ kind: "file", getAsFile: () => file })),
    types: files.length ? ["Files", ...(text ? ["text/plain"] : [])] : text ? ["text/plain"] : [],
    getData: (type: string) => type === "text/plain" ? text : ""
  } as unknown as DataTransfer;
}
const png = (name = "image.png", type = "image/png") => new File([new Uint8Array([1, 2, 3])], name, { type });

describe("粘贴与拖入图片", () => {
  it("插入的图片总是独立成段，不叠加多余空行", () => {
    const image = "![](/media/x)";
    expect(asBlock(image, "", "")).toBe(`${image}\n\n`);
    expect(asBlock(image, "文字", "")).toBe(`\n\n${image}\n\n`);
    expect(asBlock(image, "字\n", "下一段")).toBe(`\n${image}\n\n`);
    expect(asBlock(image, "\n\n", "\n\n后文")).toBe(image);
    expect(asBlock(image, "前文", "\n后文")).toBe(`\n\n${image}\n`);
  });
  it("一次多张自动成组：3、5、6 张三列，其余两列", () => {
    expect([2, 3, 4, 5, 6, 7, 8, 9].map(galleryColumns)).toEqual([2, 3, 2, 3, 3, 3, 3, 3]);
    const items = ["a", "b", "c"].map(id => ({ mediaId: `00000000-0000-4000-8000-00000000000${id === "a" ? 1 : id === "b" ? 2 : 3}`, alt: "", caption: "", source: "" }));
    expect(imagesMarkdown(items, "gallery", galleryColumns(3))).toMatch(/^:::gallery\{columns="3"\}/);
    expect(imagesMarkdown(items.slice(0, 1), "normal")).toBe(`![](/media/${items[0].mediaId})`);
  });
  it("截图粘贴上传；Word、网页等同时带文字的粘贴仍按文字处理", () => {
    expect(pastedImages(transfer([png()]))).toHaveLength(1);
    expect(pastedImages(transfer([png()], "一段从 Word 复制的文字"))).toHaveLength(0);
    // Finder and some file managers put the file name alongside a copied file.
    expect(pastedImages(transfer([png("窗边的光.png")], "窗边的光.png"))).toHaveLength(1);
    expect(pastedImages(transfer([], "只是文字"))).toHaveLength(0);
  });
  it("只挑出图片文件；没有 MIME 的文件按扩展名识别", () => {
    const files = [png("a.png"), new File(["x"], "notes.md", { type: "text/markdown" }), new File(["x"], "photo.HEIC", { type: "" })];
    expect(imageFiles(transfer(files)).map(file => file.name)).toEqual(["a.png", "photo.HEIC"]);
  });
  it("截图的默认文件名换成带时间的名字，便于在媒体库里找到", () => {
    const now = new Date(2026, 11, 10, 9, 5, 7);
    expect(uploadName(png(), 0, now)).toBe("粘贴图片-20261210-090507.png");
    expect(uploadName(png("image.jpeg", "image/jpeg"), 1, now)).toBe("粘贴图片-20261210-090507-2.jpg");
    expect(uploadName(png("窗边的光.png"), 0, now)).toBe("窗边的光.png");
  });
});
