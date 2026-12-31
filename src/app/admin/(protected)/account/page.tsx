import { permanentRedirect } from "next/navigation";

// The old address of the account: a section of the settings.
export default function AccountPage() { permanentRedirect("/admin/settings#settings-account"); }
