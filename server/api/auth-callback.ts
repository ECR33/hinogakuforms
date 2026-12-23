/**
 * Supabase にログインした際のコールバック（slack2mail と同じ形）。
 * Google 認証後に Supabase が ?code= 付きでここに返す。
 * コードと交換してセッション cookie を立て、画面側を /select-tenant にリダイレクトする。
 *
 * 注意: redirect:false のため @nuxtjs/supabase はコールバックを自動生成しない。
 * このルートが無いと、コールバック着信時に auth middleware が /login へ戻して
 * セッショントークンを取りこぼし、ログインが成立しない。
 */
import { serverSupabaseClient } from '#supabase/server'

export default defineEventHandler(async event => {
  const query = getQuery(event)
  const code = query.code as string | undefined

  if (code) {
    const supabase = await serverSupabaseClient(event)
    const { error } = await supabase.auth.exchangeCodeForSession(code)
    console.error('exchangeCodeForSession', error?.message)

    if (!error) {
      return sendRedirect(event, '/select-tenant')
    }
  }
  return sendRedirect(event, '/login?error=auth-failed')
})