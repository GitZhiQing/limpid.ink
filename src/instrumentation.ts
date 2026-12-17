export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { startCityDatabaseProvisioning } = await import("./server/session-region");
  startCityDatabaseProvisioning();
}
