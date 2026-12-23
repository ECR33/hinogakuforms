// そのテナントのイベント一覧（カタログを tenant_slug で絞る）。テナント会員のみ
import { eventsForTenant } from '#shared/catalog'
import { TENANT_SLUG_PATTERN } from '#shared/catalog'
import { requireTenantMembership } from '../utils/auth'
import { readCatalog } from '../utils/catalog'
import { selectStore } from '../utils/sheetStore'

export default defineEventHandler(async (event) => {
  const tenant = String(getQuery(event).tenant ?? '')
  if (!TENANT_SLUG_PATTERN.test(tenant)) throw createError({ statusCode: 400, statusMessage: 'tenant が不正です' })

  const membership = await requireTenantMembership(event, tenant)
  const store = await selectStore()
  const rows = eventsForTenant(await readCatalog(store), membership.slug)

  return {
    events: rows.map((r) => ({
      code: r.event_code,
      title: r.title,
      status: r.status,
      url: `/t/${r.tenant_slug}/f/${r.event_code}`,
      sheet_url: r.spreadsheet_id.startsWith('fixture-') ? null : `https://docs.google.com/spreadsheets/d/${r.spreadsheet_id}/edit`,
      created_at: r.created_at,
      updated_at: r.updated_at,
    })),
  }
})
