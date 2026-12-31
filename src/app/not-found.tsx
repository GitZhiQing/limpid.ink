import Link from "next/link";
import { Navigation } from "@/components/public/navigation";
import { ReaderScroll } from "@/components/public/reader-scroll";
import { Icon } from "@/components/icon";
import { ThemeToggle } from "@/components/ui/theme-toggle";

// Unmatched URLs render here, outside the public layout. The frame mirrors that layout with static
// text so a 404 never depends on reading site settings from the database.
export default function NotFound() {
  return <div className="sheet"><header className="site-header"><div className="header-inner">
    <div className="brand"><Link href="/" className="brand-name">Limpid.Ink</Link></div>
    <div className="header-end"><Navigation /><ThemeToggle /></div>
  </div></header><ReaderScroll><main className="reader-main not-found" id="main-content">
    <h1 className="page-heading">没有找到这页</h1>
    <p>页面不存在，或文章尚未公开。</p>
    <p className="home-more"><Link href="/archive" className="arrow-link"><Icon name="back" /><span className="arrow-link-label">返回归档</span></Link></p>
  </main></ReaderScroll></div>;
}
