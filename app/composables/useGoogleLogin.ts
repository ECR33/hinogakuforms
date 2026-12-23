/**
 * Google ログイン（Supabase OAuth の開始）。
 * ログインボタン自体が直接 signInWithOAuth を走るため、「ボタン → /login 画面 → もう一度ボタン」
 * の余分な一階層をなくせる。
 * /login ページは auth middleware の戻り先と、コールバック失敗時（?error=auth-failed）の
 * 着地として残す（login.vue からもこの composable を使う）。
 */
export function useGoogleLogin() {
  const supabase = useSupabaseClient()
  const busy = ref(false)

  async function login() {
    if (busy.value) return
    busy.value = true
    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: `${window.location.origin}/api/auth-callback` },
    })
    // 画面遷移は signInWithOAuth 側が行う。失敗時だけ busy を戻して再試行可能にする
    if (error) {
      busy.value = false
      console.error('login error', error)
    }
  }

  return { busy, login }
}