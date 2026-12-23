// フォーム削除（ソフト削除: カタログ行だけを消す）。テナント会員のみ。
// 帳簿スプレッドシートは残す = 回答データ・QR 受付の元は消えない（Sheets で確認・復元可能）。
import { EVENT_CODE_PATTERN, findEvent, TENANT_SLUG_PATTERN } from '#shared/catalog'
import { requireTenantMembership } from '../utils/auth'
import { readCatalog, removeCatalogRow } from '../utils/catalog'
import { invalidateFormCache } from '../utils/formRead'
import { selectStore } from '../utils/sheetStore'

export default defineEventHandler(async (event) => {
  const q = getQuery(event)
  const tenant = String(q.tenant ?? '')
  const code = String(q.code ?? '')
  if (!TENANT_SLUG_PATTERN.test(tenant) || !EVENT_CODE_PATTERN.test(code)) {
    throw createError({ statusCode: 400, statusMessage: 'tenant/code が不正です' })
  }

  const membership = await requireTenantMembership(event, tenant)
  const store = await selectStore()
  const row = findEvent(await readCatalog(store), membership.slug, code)
  if (!row) throw createError({ statusCode: 404, statusMessage: 'フォームが見つかりません' })

  const removed = await removeCatalogRow(store, membership.slug, code)
  invalidateFormCache(row.spreadsheet_id)

  return {
    ok: true,
    code,
    status: row.status,
    spreadsheet_id: row.spreadsheet_id,
    sheet_url: row.spreadsheet_id.startsWith('fixture-') ? null : `https://docs.google.com/spreadsheets/d/${row.spreadsheet_id}/edit`,
    removed: removed !== null,
  }
})
