import type { Metadata } from "next";
import { cookies } from "next/headers";
import { normalizeTheme, themeAttribute, THEME_COOKIE } from "@/lib/theme";
import "./globals.css";
import "katex/dist/katex.min.css";

export const metadata: Metadata = {
  title: { default: "Limpid.Ink · 至清的博客", template: "%s · Limpid.Ink" },
  description: "Limpid.Ink，至清的博客。问渠那得清如许？为有源头活水来。"
};

// The version is the stylesheet's content hash (see next.config.ts): browsers keep it until it changes.
const fonts = `/fonts/fonts.css?v=${process.env.LIMPID_FONTS_VERSION}`;
export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // The explicit choice is applied before paint by the server, so the first frame never flashes the
  // other theme. With no cookie the CSS media query follows the operating system without any script.
  const choice = normalizeTheme((await cookies()).get(THEME_COOKIE)?.value);
  const theme = themeAttribute(choice);
  return <html lang="zh-CN" data-theme={theme} data-theme-choice={choice}><head><link rel="stylesheet" href={fonts} /></head><body>{children}</body></html>;
}
