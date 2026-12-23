<script setup lang="ts">
// Google OAuth 1回のみ。slack2mail と同一の Supabase プロジェクト・同一 Google OAuth client を使う。
// トップやヘッダーのボタンは直接認証を走るため、この画面は auth middleware の戻り先と
// コールバック失敗時（?error=auth-failed）の着地として残す。
const { busy, login } = useGoogleLogin()
const route = useRoute()
const failed = route.query.error === 'auth-failed'
</script>

<template>
  <div>
    <h1 class="mb-3 text-xl font-semibold">ログイン</h1>
    <p class="mb-4 text-sm text-gray-600">テナント会員（役員）の Google アカウントでログインします。</p>
    <p v-if="failed" class="mb-3 text-sm text-red-600">認証に失敗しました。もう一度お試しください。</p>
    <button class="btn-primary" :disabled="busy" @click="login">Google でログイン</button>
  </div>
</template>