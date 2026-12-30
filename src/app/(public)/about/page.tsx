import { readSettings } from "@/server/settings";
import { renderMarkdown } from "@/server/markdown";
import { Prose } from "@/components/public/prose";

export const metadata = { title: "关于", alternates: { canonical: "/about" } };
export default async function AboutPage() {
  const { values } = readSettings();
  const { html } = await renderMarkdown(values.aboutMarkdown, undefined, { wait: true, lineBreaks: values.lineBreaks });
  return <section><h1 className="page-heading">关于</h1><div className="reader"><Prose html={html} /></div></section>;
}
