// event_code の変更（code のローテーション）。テナント会員のみ。
// ねらい: 締切後の再オープン時などに、新しいリンクを知っている人だけを回答者にできるようにする。
//   - 旧 code は 404 になる（旧リンク・推測 URL からの書き込みを防ぐ）
//   - 帳簿スプレッドシート（回答データ・受付コードの元）はそのまま。catalog 行の code だけ差し替える
//   - 受付コードの先頭桁は meta.reception_prefix に固定済みなので、既存申込の訂正照合は影響を受けない
import { EVENT_CODE_PATTERN, findEvent, TENANT_SLUG_PATTERN } from '#shared/catalog'
import { requireTenantMembership } from '../utils/auth'
import { readCatalog, renameCatalogRow } from '../utils/catalog'
import { selectStore } from '../utils/sheetStore'

export default defineEventHandler(async (event) => {
  const body = await readBody<{ tenant?: string; code?: string; new_code?: string }>(event)
  const tenant = String(body?.tenant ?? '')
  const code = String(body?.code ?? '')
  const newCode = String(body?.new_code ?? '')
  if (!TENANT_SLUG_PATTERN.test(tenant) || !EVENT_CODE_PATTERN.test(code) || !EVENT_CODE_PATTERN.test(newCode)) {
    throw createError({ statusCode: 400, statusMessage: 'tenant / code / new_code の書式が不正です' })
  }
  if (newCode === code) throw createError({ statusCode: 400, statusMessage: '変更後の code が現在の code と同じです' })

  const membership = await requireTenantMembership(event, tenant)
  const store = await selectStore()
  // fresh 読み（bypassCache）: キャッシュの古いエントリで「new_code は空いている」と誤判定しないようにする
  const catalog = await readCatalog(store, true)
  if (!findEvent(catalog, membership.slug, code)) throw createError({ statusCode: 404, statusMessage: 'フォームが見つかりません' })
  if (findEvent(catalog, membership.slug, newCode)) throw createError({ statusCode: 409, statusMessage: 'その code は既に使われています。別の code を指定してください' })

  const renamed = await renameCatalogRow(store, membership.slug, code, newCode, (event.context.user as { email?: string } | undefined)?.email ?? 'app')
  if (!renamed) throw createError({ statusCode: 404, statusMessage: 'フォームが見つかりません' })

  return {
    ok: true,
    code: newCode,
    url: `/t/${membership.slug}/f/${newCode}`,
    build_url: `/t/${membership.slug}/build/${newCode}`,
    spreadsheet_id: renamed.spreadsheet_id,
  }
})
