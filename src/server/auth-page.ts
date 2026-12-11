import { cache } from "react";
import { headers } from "next/headers";
import { redirect, notFound } from "next/navigation";
import { getSessionCookie } from "better-auth/cookies";
import { hasAdministrator } from "./admin-account";
import { requireAdmin } from "./auth";
import { getDatabase } from "./db";
import { AppError } from "./errors";

/** Whether a public page is being read by the signed-in owner. Readers without a session cookie are
 *  answered from the request alone, without touching the database. A failed check only hides the owner's
 *  shortcuts: it never breaks the page. */
export const ownerVisit = cache(async () => {
  const incoming = new Headers(await headers());
  if (!getSessionCookie(incoming)) return false;
  try { await requireAdmin(incoming); return true; }
  catch (error) {
    if (!(error instanceof AppError)) console.error("[limpid] Owner check failed:", error instanceof Error ? error.name : "UnknownError");
    return false;
  }
});

export async function requireAdminPage() {
  try { return await requireAdmin(new Headers(await headers())); }
  catch (error) {
    // Before the owner exists, every admin page leads to the first-start account form.
    if (error instanceof AppError && error.status === 401) redirect(hasAdministrator(getDatabase()) ? "/admin/login" : "/admin/setup");
    if (error instanceof AppError && error.status === 403) notFound();
    throw error;
  }
}
