import { headers } from "next/headers";
import { redirect, notFound } from "next/navigation";
import { hasAdministrator } from "./admin-account";
import { requireAdmin } from "./auth";
import { getDatabase } from "./db";
import { AppError } from "./errors";

export async function requireAdminPage() {
  try { return await requireAdmin(new Headers(await headers())); }
  catch (error) {
    // Before the owner exists, every admin page leads to the first-start account form.
    if (error instanceof AppError && error.status === 401) redirect(hasAdministrator(getDatabase()) ? "/admin/login" : "/admin/setup");
    if (error instanceof AppError && error.status === 403) notFound();
    throw error;
  }
}
