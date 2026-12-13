import { permanentRedirect } from "next/navigation";
import { legacySection } from "@/lib/settings-sections";

// Maintenance is four sections of the settings now (2026-12-14); ?tab= picks which, ?item= carries over.
export default async function MaintenancePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { tab, item } = await searchParams;
  const section = legacySection("maintenance", typeof tab === "string" ? tab : null);
  permanentRedirect(`/admin/settings/${section}${typeof item === "string" && section === "backups" ? `?item=${encodeURIComponent(item)}` : ""}`);
}
