// HMAC 署名付きメール中継クライアント（design.md §4）。中継サービス本体は VM の mail-relay コンテナ。
// env が無いなら送信せず '未送信'（submit 経路は先に進む）。
import { envCandidates } from './sheetsClient'

export type MailStatus = '済' | '未送信' | '失敗' | '不要' // '不要' = フォームが確認メールを無効（meta.send_mail=false。submitRun は中継を通さない）

export interface RelayMail {
  to: string
  subject: string
  body: string
  /** 差出人住所（フォームごとの meta.mail_from）。空 '' 可 — 中継がテナントの既定アカウント（mail_account default=true）で解決する */
  from: string
  /** テナント slug（中継が SMTP/IMAP 設定と差出人アカウントを Supabase から解決する） */
  tenant: string
  /** 冪等キー */
  id: string
  /** QR payload 文字列（tenant|code|番号）。中継が PNG を cid:qr で添付する */
  qr?: string
}

async function hmacHex(key: string, text: string): Promise<string> {
  const subtle = globalThis.crypto?.subtle
  const keyBytes = new TextEncoder().encode(key)
  const msgBytes = new TextEncoder().encode(text)
  if (subtle) {
    const k = await subtle.importKey('raw', keyBytes as unknown as BufferSource, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
    const sig = await subtle.sign('HMAC', k, msgBytes)
    return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('')
  }
  const { createHmac } = await import('node:crypto')
  return createHmac('sha256', key).update(msgBytes).digest('hex')
}

export async function sendRelayMail(mail: RelayMail): Promise<MailStatus> {
  const url = envCandidates('MAIL_RELAY_URL')[0]
  const key = envCandidates('MAIL_RELAY_KEY')[0]
  if (!url || !key) return '未送信'

  const payload = JSON.stringify(mail)
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-relay-signature': await hmacHex(key, payload) },
    body: payload,
    // 中継処理（Supabase 解決 + QR + SMTP + IMAP Sent 書込み）の往復。10s だと遅い時に
    // 「失敗」表示でも実際に送信済みになる（冪等キーで再送はキャッシュから返る）ため 30s に
    signal: AbortSignal.timeout(30000),
  }).catch(() => null)
  if (!res) return '失敗'
  return res.ok ? '済' : '失敗'
}
