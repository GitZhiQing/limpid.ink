import type { Metadata } from "next";
import "./globals.css";
import "katex/dist/katex.min.css";

export const metadata: Metadata = {
  title: { default: "Limpid.Ink · 至清的博客", template: "%s · Limpid.Ink" },
  description: "Limpid.Ink，至清的博客。长一点的文字放进文章，短一点的想法留在小记。"
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="zh-CN"><head><link rel="stylesheet" href="/fonts/fonts.css" /></head><body>{children}</body></html>;
}
