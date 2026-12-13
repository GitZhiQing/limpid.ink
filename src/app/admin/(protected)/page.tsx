import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { PLACE_COOKIE, adminPlace } from "@/lib/admin-place";

// Back to where the owner was last; the first time, the articles.
export default async function AdminIndex() { redirect(adminPlace((await cookies()).get(PLACE_COOKIE)?.value)); }
