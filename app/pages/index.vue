<script setup lang="ts">
// ブランドトップ（公開ページ）。
const user = useSupabaseUser()
const { busy, login } = useGoogleLogin()
</script>

<template>
  <div>
    <h1 class="mb-2 text-xl font-semibold">hinogakuforms</h1>
    <p class="mb-4 text-sm text-gray-600">
      受付・申込みフォーム。記入画面はリンクを開くだけで使えます（認証不要）。
    </p>
    <p v-if="user" class="mb-3">
      <NuxtLink to="/select-tenant" class="btn-primary">フォーム作成へ</NuxtLink>
    </p>
    <button v-else class="btn-primary" :disabled="busy" @click="login">ログイン（Google）</button>
  </div>
</template>