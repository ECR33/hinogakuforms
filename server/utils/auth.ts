// サーバ側 API のテナント会員ガード（§5: API 側でも membership を確認する）。
// RLS はユーザー JWT に依存するので、セッション cookie の access_token でクライアントを作る。
// cookie の復号（base64url・チャンク分割）は @supabase/ssr に一任する（自前パースは形式変化に弱く、401 誤判定を招くため）
import type { H3Event } from 'h3'
import { serverSupabaseClient, serverSupabaseUser } from '#supabase/server'
import type { TenantInfo } from '../../app/composables/useTenant'

export function fixtureTenant(slug = 'devpt'): TenantInfo {
  return { tenant_id: `fixture-${slug}`, slug, name: 'dev テナント', brand_name: 'dev テナント', brand_icon_url: '' }
}

/** セッション cookie から Supabase クライアントを作る（RLS は JWT に依存するため）。未ログインなら 401 */
export async function userSupabaseClient(event: H3Event) {
  const client = await serverSupabaseClient(event)
  const user = await serverSupabaseUser(event).catch(() => null)
  if (!user) throw createError({ statusCode: 401, statusMessage: 'ログインが必要です' })
  return client
}

export async function requireTenantMembership(event: H3Event, slug: string): Promise<TenantInfo> {
  if (fixturesEnabled() && slug === 'devpt') return fixtureTenant(slug)

  const client = await userSupabaseClient(event)
  const { data, error } = await client
    .from('tenant_users')
    .select('tenant_id, tenants!inner(name, slug, brand_name, brand_icon_url)')
    .eq('tenants.slug', slug)
    .maybeSingle()

  if (error || !data) throw createError({ statusCode: 403, statusMessage: 'このテナントの会員ではありません' })

  const t = data.tenants as { name: string; slug: string; brand_name: string | null; brand_icon_url: string | null }
  return {
    tenant_id: data.tenant_id,
    slug: t.slug,
    name: t.name,
    brand_name: t.brand_name ?? t.name,
    brand_icon_url: t.brand_icon_url ?? '',
  }
}