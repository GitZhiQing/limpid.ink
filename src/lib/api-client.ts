export class ApiError extends Error {
  constructor(public status: number, message: string, public details?: Record<string, unknown>) { super(message); }
}

export async function apiRequest<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      ...init,
      credentials: "same-origin",
      cache: "no-store",
      headers: { "Content-Type": "application/json", ...init?.headers }
    });
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") throw error;
    throw new ApiError(0, "无法连接服务器。内容尚未确认保存，请保留当前内容并重试。");
  }
  const payload = await response.json().catch(() => null);
  if (!response.ok) throw new ApiError(response.status, payload?.error?.message ?? "操作失败，尚未确认成功。", payload?.error?.details);
  if (payload === null) throw new ApiError(500, "服务器响应异常，操作尚未确认成功。");
  return payload as T;
}
