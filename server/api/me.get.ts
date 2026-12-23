// 自分のテナント一覧（テナント選択画面用）。dev fixture では devpt モックを返す
import { fixtureTenant, userSupabaseClient } from '../utils/auth'

export default defineEventHandler(async (event) => {
  if (fixturesEnabled()) {
    return { tenants: [fixtureTenant('devpt')] }
  }
  const client = await userSupabaseClient(event)
  const { data, error } = await client
    .from('tenant_users')
    .select('tenant_id, tenants!inner(slug, name, brand_name, brand_icon_url)')
  if (error) throw createError({ statusCode: 502, statusMessage: 'テナント一覧の取得失敗' })
  return {
    tenants: (data ?? []).map((r) => {
      const t = r.tenants as { slug: string; name: string; brand_name: string | null; brand_icon_url: string | null }
      return { tenant_id: r.tenant_id, slug: t.slug, name: t.name, brand_name: t.brand_name ?? t.name, brand_icon_url: t.brand_icon_url ?? '' }
    }),
  }
})
