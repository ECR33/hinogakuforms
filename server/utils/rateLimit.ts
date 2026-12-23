// 滑り窓レート制限（isolate メモリ。Workers の Free 枠で十分。持久化はしない）
const windows = new Map<string, number[]>()

export function rateLimit(key: string, limit: number, windowMs = 60_000): boolean {
  const now = Date.now()
  const arr = (windows.get(key) ?? []).filter((t) => now - t < windowMs)
  if (arr.length >= limit) {
    windows.set(key, arr)
    return false
  }
  arr.push(now)
  windows.set(key, arr)
  // 古いエントリ掃除
  if (windows.size > 1000) {
    for (const [k, v] of windows) {
      if (v.every((t) => now - t >= windowMs)) windows.delete(k)
    }
  }
  return true
}
