import { headers } from "next/headers";
import { redirect, notFound } from "next/navigation";
import { requireAdmin } from "./auth";
import { AppError } from "./errors";

export async function requireAdminPage() {
  try { return await requireAdmin(new Headers(await headers())); }
  catch (error) {
    if (error instanceof AppError && error.status === 401) redirect("/admin/login");
    if (error instanceof AppError && error.status === 403) notFound();
    throw error;
  }
}
