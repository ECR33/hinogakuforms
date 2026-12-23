// hinogakuforms: Nuxt 4 + Nitro(cloudflare-module preset)。hinotike と同じ wrangler 構成。
// 認証は @nuxtjs/supabase に委譲(slack2mail と同一プロジェクト・同一 Google OAuth client)。
import tailwindcss from '@tailwindcss/postcss'

export default defineNuxtConfig({
  compatibilityDate: '2025-09-14',
  devtools: { enabled: false },

  // Nuxt 4 は外部 postcss.config.js をサポートしない(NUXT_B5004) → vite 側に直接置く
  vite: {
    css: {
      postcss: { plugins: [tailwindcss] },
    },
  },

  nitro: {
    preset: 'cloudflare-module',
  },

  modules: ['@nuxtjs/supabase'],
  supabase: {
    redirect: false, // 認証制御は app/middleware/auth.global.ts（公開ページホワイトリストを含む）
    types: false, // DB 型は generated なしで unknown（RLS 依存のクエリは runtime で検証）
    redirectOptions: {
      login: '/login',
      callback: '/api/auth-callback',
      exclude: ['/'],
    },
  },

  css: ['~/assets/css/main.css'],

  runtimeConfig: {
    public: {
      // dev 検証: FIXTURES=1なら認証モック(devpt) + FixtureStore。本番では必ず off
      fixtures: process.env.FIXTURES === '1',
    },
  },
})
