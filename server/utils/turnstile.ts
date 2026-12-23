import { envCandidates } from './sheetsClient'

/** Turnstile 検証。secret が無い環境は 'skip'。
 * 設計決定（§10-15）: skip。bot 抑止は nonce・レート制限・中継上限に任せる。
 * 有効化する場合は siteKey（フロントのウィジェット描画）と secret の**両方**が必要 — secret だけ設定すると
 * フロントが token を送らず全送信が 403 になる（この関数は token 不在でも fail を返す）。
 * spam・不正アクセスの兆候が出たら再検討。 */
export async function verifyTurnstile(token: string | undefined, ip: string): Promise<'skip' | 'ok' | 'fail'> {
  const secret = envCandidates('NUXT_TURNSTILE_SECRET_KEY')[0]
  if (!secret) return 'skip'
  if (!token) return 'fail'
  const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ secret, response: token, remoteip: ip }),
    signal: AbortSignal.timeout(8000),
  }).catch(() => null)
  if (!res || !res.ok) return 'fail'
  const json = (await res.json().catch(() => null)) as { success?: boolean } | null
  return json?.success ? 'ok' : 'fail'
}
