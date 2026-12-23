// 確認メールの差出人アカウント一覧（テナント会員）。builder の差出人ドロップダウン（meta.mail_from）が使う。
// mail_account は slack2mail のサーバ定義ページが登録するテーブル（差出人名・住所・パスワード）。
// パスワードは返さない（name / email_addr のみ）。未設定のフォームは中継が既定アカウント（default=true）で解決する。
import { TENANT_SLUG_PATTERN } from '#shared/catalog'
import { requireTenantMembership, userSupabaseClient } from '../utils/auth'
import { fixturesEnabled } from '../utils/sheetStore'

export interface MailAccount {
  name: string
  email_addr: string
  is_default: boolean
}

export default defineEventHandler(async (event) => {
  const slug = String(getQuery(event).tenant ?? '')
  if (!TENANT_SLUG_PATTERN.test(slug)) throw createError({ statusCode: 400, statusMessage: 'tenant が不正です' })

  const membership = await requireTenantMembership(event, slug)

  // dev は Supabase を読まない（fixture の差出人を返す）
  if (fixturesEnabled()) {
    return {
      accounts: [
        { name: 'サンプル 事務', email_addr: 'info@devpt.example', is_default: true },
        { name: 'サンプル 担当', email_addr: 'staff@devpt.example', is_default: false },
      ] satisfies MailAccount[],
    }
  }

  const client = await userSupabaseClient(event)
  const { data, error } = await client
    .from('mail_account')
    .select('name, email_addr, default')
    .eq('tenant_id', membership.tenant_id)

  // RLS で会員に SELECT が無い場合は空になる（その場合は slack2mail 管理者が差出人を登録し、
  // フォーム側の meta.mail_from に住所を直接書いて運用する — runbook §4 参照）
  if (error) throw createError({ statusCode: 500, statusMessage: `差出人一覧の取得に失敗しました: ${error.message}` })

  const accounts: MailAccount[] = (data ?? []).map((row) => ({
    name: String((row as { name?: string }).name ?? ''),
    email_addr: String((row as { email_addr?: string }).email_addr ?? ''),
    is_default: Boolean((row as { default?: boolean }).default),
  }))
  // 既定アカウントを先頭に（ドロップダウンの既定選択肢と揃える）
  accounts.sort((a, b) => Number(b.is_default) - Number(a.is_default))
  return { accounts }
})