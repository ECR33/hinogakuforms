// 送信（記入者・認証不要）。design.md §4/§7: シート書込み → 中継送信の順。
// nonce 冪等（isolate メモリ TTL 10分）・レート制限(ip|tenant / email|tenant)・Turnstile(secret 無しならskip)。
// クローズ後（締切超過の自動クローズ含む）は「訂正のみ」: 受付コードが existingNo と一致すれば再提出を通す。
import { EVENT_CODE_PATTERN, findEvent, TENANT_SLUG_PATTERN } from '#shared/catalog'
import { correctionWindowOpen, deadlinePassed } from '#shared/schema'
import { parseReceptionCode } from '#shared/reception'
import { updateCatalogRow } from '../utils/catalog'
import { readCatalog } from '../utils/catalog'
import { readForm } from '../utils/formRead'
import { rateLimit } from '../utils/rateLimit'
import { selectStore } from '../utils/sheetStore'
import { submitRun, type SubmitResult } from '../utils/submitRun'
import { verifyTurnstile } from '../utils/turnstile'

const NONCE_TTL_MS = 10 * 60_000
const nonceSeen = new Map<string, { at: number; result: SubmitResult }>()

export default defineEventHandler(async (event) => {
  const body = await readBody<{
    tenant?: string
    code?: string
    items?: Record<string, unknown>
    repeats?: Record<string, unknown>[]
    nonce?: string
    existingNo?: number | null
    /** 訂正提出では任意: 入力した受付コード（existingNo と一致すること。受付中でも照合する） */
    reception_code?: string
    turnstile?: string
  }>(event)

  const tenant = String(body?.tenant ?? '')
  const code = String(body?.code ?? '')
  if (!TENANT_SLUG_PATTERN.test(tenant) || !EVENT_CODE_PATTERN.test(code)) {
    throw createError({ statusCode: 400, statusMessage: 'tenant/code が不正です' })
  }
  const items = body?.items ?? {}
  const nonce = String(body?.nonce ?? '')
  if (!nonce) throw createError({ statusCode: 400, statusMessage: 'nonce は必須です' })
  const existingNo = typeof body?.existingNo === 'number' && body.existingNo > 0 ? body.existingNo : null

  const store = await selectStore()
  const row = findEvent(await readCatalog(store), tenant, code)
  if (!row) throw createError({ statusCode: 404, statusMessage: 'フォームが見つかりません' })
  const form = await readForm(store, row.spreadsheet_id)

  // 締切超過なら自動クローズ（カタログ同期は best-effort）
  const autoClosed = row.status === 'open' && deadlinePassed(form.meta.deadline)
  if (autoClosed) {
    try {
      await updateCatalogRow(store, tenant, code, 'closed', 'auto-deadline')
    } catch {
      // 無視（送信判定はこの時点で閉じ扱い）
    }
  }

  // 受付中かどうか。閉じているなら「訂正（受付コード一致の再提出）」だけ通す
  const open = row.status === 'open' && !autoClosed
  if (!open) {
    if (existingNo !== null && correctionWindowOpen(form.meta, true)) {
      const no = parseReceptionCode(tenant, code, String(body?.reception_code ?? ''), form.meta.receptionPrefix)
      if (no !== null && no === existingNo) {
        // 訂正として承認 — ここから下は通常送信と同じ経路（同じ番号行の更新）
      } else {
        throw createError({ statusCode: 403, statusMessage: '訂正はフォームページで受付コードを入力してください' })
      }
    } else {
      throw createError({ statusCode: 403, statusMessage: 'このフォームは受付中ではありません' })
    }
  } else if (existingNo !== null && String(body?.reception_code ?? '') !== '') {
    // 受付中の再提出: 受付コードが渡ってきたら existingNo との一致を照合する（訂正モード由来）
    const no = parseReceptionCode(tenant, code, String(body?.reception_code ?? ''), form.meta.receptionPrefix)
    if (no === null || no !== existingNo) {
      throw createError({ statusCode: 403, statusMessage: '受付コードがこの申込の記録と一致しません' })
    }
  }

  const ip = getRequestIP(event, { xForwardedFor: true }) ?? 'unknown'
  const email = String(items.mail ?? '') // rate key は項目 key 'mail' の値（heuristics。シート側は正規化値を権限とする）
  if (!rateLimit(`ip|${tenant}|${ip}`, 10)) throw createError({ statusCode: 429, statusMessage: '送信頻度上限（10/min）' })
  if (email && !rateLimit(`email|${tenant}|${email}`, 5)) throw createError({ statusCode: 429, statusMessage: '送信頻度上限（5/min/メール）' })

  const ts = await verifyTurnstile(body?.turnstile, ip)
  if (ts === 'fail') throw createError({ statusCode: 403, statusMessage: 'Turnstile 検証に失敗しました' })

  const seen = nonceSeen.get(nonce)
  if (seen && Date.now() - seen.at < NONCE_TTL_MS) return seen.result // 冪等: 同じ nonce は再実行しない
  if (nonceSeen.size > 500) {
    const now = Date.now()
    for (const [k, v] of nonceSeen) if (now - v.at >= NONCE_TTL_MS) nonceSeen.delete(k)
  }

  const result = await submitRun(store, {
    tenant,
    code,
    spreadsheetId: row.spreadsheet_id,
    items: form.items,
    options: form.options,
    meta: form.meta,
    payload: { ...items, repeats: Array.isArray(body?.repeats) ? body.repeats : [] },
    existingNo,
    nonce,
  })

  if (!result.ok) throw createError({ statusCode: 400, statusMessage: '記入内容が不正です', data: { issues: result.issues } })
  nonceSeen.set(nonce, { at: Date.now(), result })
  return result
})
