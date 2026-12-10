export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: Record<string, unknown>
  ) {
    super(message);
    this.name = "AppError";
  }
}

export function missing(message = "没有找到该内容。") {
  return new AppError(404, "NOT_FOUND", message);
}

export function conflict(message = "内容已在另一个窗口更新。请保留本地内容并重新加载。", details?: Record<string, unknown>) {
  return new AppError(409, "CONFLICT", message, details);
}
