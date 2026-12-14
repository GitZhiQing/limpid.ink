import { permanentRedirect } from "next/navigation";
import { legacyMaintenance } from "@/lib/settings-sections";

export default async function MaintenancePage({ searchParams }: { searchParams: Promise<{ tab?: string | string[] }> }) {
  permanentRedirect(legacyMaintenance((await searchParams).tab));
}
