import { permanentRedirect } from "next/navigation";

// The account is a section of the settings now (2026-12-14).
export default function AccountPage() { permanentRedirect("/admin/settings/account"); }
