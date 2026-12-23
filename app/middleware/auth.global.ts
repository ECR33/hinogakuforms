// 認証グローバル middleware（slack2mail と同じ根: tenant_users の RLS = is_member_of_tenant）。
// 公開: /（ブランドトップ）・/login・/unauthorized・/t/<slug>/f/<code>（記入画面は認証不要）。
// /login へ送るのは会員ページ（テナント一覧・ビルダー・テナント選択）だけ。
// 打ち間違いの URL（大文字・末尾スラッシュ付きの回答 URL）は正規形へ 301。
// どちらにも当たらない未知のパスは router に通し、 NotFound ページ（app/error.vue）を出す。
// defineNuxtRouteMiddleware / navigateTo / useState は Nuxt の auto-import に任せる（明示 import はビルドエラー誘発）。
export default defineNuxtRouteMiddleware(async (to) => {
  const publicPaths = ['/', '/login', '/unauthorized']
  if (publicPaths.includes(to.path)) return

  // 公開の回答 URL。slug/code は小文字強制（TENANT_SLUG_PATTERN / EVENT_CODE_PATTERN）なので
  // 大文字化は安全に小文字化できる。末尾スラッシュも除去して正規形へ 301（大文字・両方の混在も可）。
  const formUrl = to.path.match(/^\/t\/([^/]+)\/f\/([^/]+)\/?$/i)
  if (formUrl) {
    const canonical = `/t/${formUrl[1].toLowerCase()}/f/${formUrl[2].toLowerCase()}`
    if (to.path !== canonical) return navigateTo(canonical, { redirect: { statusCode: 301 } })
    return
  }

  // /login へ送るのは会員ページの形だけ（/select-tenant・/t/<slug>・/t/<slug>/build/<code>）。
  // それ以外（/t/・/t/<slug>/foo など構造として不正な URL）は 404 ページへ。
  // 末尾のスラッシュは任意（/t/<slug> と /t/<slug>/ のどちらも会員ページ）。
  // スラッシュ無しが正则に引っかからないと認証抜きで会員ページが描画されてしまうため注意。
  const memberPath =
    to.path === '/select-tenant' || /^\/t\/[^/]+(\/build\/[^/]+)?\/?$/.test(to.path)
  if (!memberPath) return

  const tenant = useCurrentTenant()

  // dev 検証モード(FIXTURES=1): devpt は membership モック。ログインなしで管理画面を試せる
  if (useRuntimeConfig().public.fixtures) {
    if (to.path === '/select-tenant') { tenant.value = null; return }
    if (to.params.slug === 'devpt') {
      tenant.value = { tenant_id: 'fixture-devpt', slug: 'devpt', name: 'dev テナント', brand_name: 'dev テナント', brand_icon_url: '' }
      return
    }
  }

  const user = useSupabaseUser()
  if (!user.value) return navigateTo('/login')

  if (to.path === '/select-tenant') {
    // テナント選択画面にいる間は「現在のテナント」を確定させない
    tenant.value = null
    return
  }

  const slug = to.params.slug as string | undefined
  if (!slug) return navigateTo('/select-tenant')

  const supabase = useSupabaseClient()
  const { data, error } = await supabase
    .from('tenant_users')
    .select('tenant_id, tenants!inner(name, slug, brand_name, brand_icon_url)')
    .eq('tenants.slug', slug)
    .maybeSingle()

  if (error || !data) {
    tenant.value = null
    return navigateTo('/unauthorized')
  }

  tenant.value = {
    tenant_id: data.tenant_id,
    slug: data.tenants!.slug,
    name: data.tenants!.name,
    brand_name: data.tenants!.brand_name ?? data.tenants!.name,
    brand_icon_url: data.tenants!.brand_icon_url ?? '',
  }
})
