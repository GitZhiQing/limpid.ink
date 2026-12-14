import { SettingsNav } from "@/components/admin/settings-nav";

// The settings: the three pages (site, account, maintenance) at the left, the page at the right.
export default function SettingsLayout({ children }: { children: React.ReactNode }) {
  return <div className="lk-page lk-settings">
    <SettingsNav />
    <div className="lk-settings-body">{children}</div>
  </div>;
}
