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
// Theme switches change <html> without a reload, so keep the favicon links in step with it.
const faviconSync = `
(function () {
  var root = document.documentElement;
  function apply() {
    var explicit = root.dataset.theme === "light" || root.dataset.theme === "dark" ? root.dataset.theme : "";
    var wanted = explicit ? [explicit] : ["light", "dark"];
    var links = Array.prototype.slice.call(document.querySelectorAll('link[rel="icon"][data-theme-icon]'));
    var same = links.length === wanted.length && links.every(function (link, index) {
      var theme = wanted[index];
      var media = "(prefers-color-scheme: " + theme + ")";
      return link.getAttribute("data-theme-icon") === theme && (explicit ? !link.hasAttribute("media") : link.getAttribute("media") === media);
    });
    if (same) return;
    links.forEach(function (link) { link.remove(); });
    wanted.forEach(function (theme) {
      var link = document.createElement("link");
      link.rel = "icon";
      link.type = "image/svg+xml";
      link.href = "/icons/favicon-" + theme + ".svg";
      link.setAttribute("data-theme-icon", theme);
      if (!explicit) link.media = "(prefers-color-scheme: " + theme + ")";
      document.head.appendChild(link);
    });
  }
  new MutationObserver(apply).observe(root, { attributes: true, attributeFilter: ["data-theme", "data-theme-choice"] });
})();
`;
export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // The explicit choice is applied before paint by the server, so the first frame never flashes the
  // other theme. With no cookie the CSS media query follows the operating system without any script.
  const choice = normalizeTheme((await cookies()).get(THEME_COOKIE)?.value);
  const theme = themeAttribute(choice);
  // Without a cookie the browser picks the light or dark icon through the media query; an explicit
  // choice selects one icon here, and the head script follows theme switches without a reload.
  const icons = choice === "system"
    ? <>
      <link rel="icon" href="/icons/favicon-light.svg" type="image/svg+xml" media="(prefers-color-scheme: light)" data-theme-icon="light" />
      <link rel="icon" href="/icons/favicon-dark.svg" type="image/svg+xml" media="(prefers-color-scheme: dark)" data-theme-icon="dark" />
    </>
    : <link rel="icon" href={`/icons/favicon-${choice}.svg`} type="image/svg+xml" data-theme-icon={choice} />;
  return <html lang="zh-CN" data-theme={theme} data-theme-choice={choice}><head><link rel="stylesheet" href={fonts} />{icons}<script dangerouslySetInnerHTML={{ __html: faviconSync }} /></head><body>{children}</body></html>;
}
