import { SettingsNav } from "@/components/admin/settings-nav";

// One page for the site, the account and maintenance (plan 4.2): the sections at the left, the
// section's content at the right.
export default function SettingsLayout({ children }: { children: React.ReactNode }) {
  return <div className="lk-page lk-settings">
    <SettingsNav />
    <div className="lk-settings-body">{children}</div>
  </div>;
}
