/** 主进程与渲染层之间统一的返回结构：要么成功带数据，要么失败带一句能给用户看的话 */
export type Result<T> = { ok: true; data: T } | { ok: false; error: string }
