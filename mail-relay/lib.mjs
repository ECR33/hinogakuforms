// メール中継のロジック（HTTP サーバ本体は server.mjs）。テスト可能な純粋部分。
import { createHmac, timingSafeEqual } from 'node:crypto'

export const PAYLOAD_MAX_BYTES = 64 * 1024

export function hmacHex(key, text) {
  return createHmac('sha256', key).update(text).digest('hex')
}

export function verifySignature(key, signature, rawBody) {
  if (typeof signature !== 'string' || signature.length !== 64) return false
  const expected = hmacHex(key, rawBody)
  try {
    return timingSafeEqual(Buffer.from(signature, 'utf8'), Buffer.from(expected, 'utf8'))
  } catch {
    return false
  }
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const TENANT_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/

/** ペイロード検証。不正ならreasons 配列 */
export function validatePayload(p, allowedFrom) {
  const reasons = []
  if (!p || typeof p !== 'object') return ['payload はオブジェクトです']
  if (typeof p.to !== 'string' || !EMAIL_RE.test(p.to)) reasons.push('to がメールアドレス書式ではありません')
  if (typeof p.subject !== 'string' || p.subject.length === 0 || p.subject.length > 200) reasons.push('subject は 1-200 文字')
  if (typeof p.body !== 'string' || p.body.length === 0 || p.body.length > 40_000) reasons.push('body は 1-40000 文字')
  if (p.html !== undefined && typeof p.html !== 'string') reasons.push('html は文字列または省略')
  // from は任意（省略 or 空 '' = フォーム差出人未設定 → 既定アカウントで送信）。書くなら書式と許可リストを満たすこと
  if (p.from !== undefined && (typeof p.from !== 'string' || (p.from !== '' && !EMAIL_RE.test(p.from)))) reasons.push('from がメールアドレス書式ではありません（空または省略可）')
  if (typeof p.from === 'string' && p.from !== '' && allowedFrom.length > 0 && !allowedFrom.includes(p.from.toLowerCase())) reasons.push(`from が許可リストにありません: ${p.from}`)
  if (typeof p.id !== 'string' || p.id.length === 0 || p.id.length > 128) reasons.push('id は 1-128 文字（冪等キー）')
  if (typeof p.tenant !== 'string' || !TENANT_RE.test(p.tenant)) reasons.push('tenant slug 書式不正')
  if (p.qr !== undefined && (typeof p.qr !== 'string' || p.qr.length > 512)) reasons.push('qr は 512 文字以下')
  return reasons
}

/** 通/時の上限（仮置き 200/h。env で更正 — §10-9） */
export function hourQuota(limit, nowMs) {
  const stamps = []
  return {
    take() {
      const cut = nowMs() - 3600_000
      while (stamps.length && stamps[0] < cut) stamps.shift()
      if (stamps.length >= limit) return false
      stamps.push(nowMs())
      return true
    },
    count: () => stamps.length,
  }
}

/** 同一宛先の最小間隔 */
export function sameToRate(intervalMs, nowMs) {
  const last = new Map()
  return {
    ok(to) {
      const t = nowMs()
      const prev = last.get(to.toLowerCase())
      if (prev !== undefined && t - prev < intervalMs) return false
      last.set(to.toLowerCase(), t)
      return true
    },
  }
}

/** 冪等: 同じ id は送信結果を再利用 */
export function idempotency(ttlMs, nowMs) {
  const seen = new Map()
  return {
    get(id) {
      const hit = seen.get(id)
      if (hit && nowMs() - hit.at < ttlMs) return hit.result
      return undefined
    },
    set(id, result) {
      seen.set(id, { at: nowMs(), result })
      if (seen.size > 1000) {
        const t = nowMs()
        for (const [k, v] of seen) if (t - v.at >= ttlMs) seen.delete(k)
      }
    },
  }
}

export function escapeHtml(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

/** text を HTML 版に: 改行 → <br> + QR img（cid:qr） */
export function htmlFromText(text, withQr) {
  const escaped = escapeHtml(text).replace(/\n/g, '<br>\n')
  return `<div>${escaped}</div>${withQr ? '<p><img src="cid:qr" alt="QRコード" width="200"></p>' : ''}`
}
