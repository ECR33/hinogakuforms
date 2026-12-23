<script setup lang="ts">
// ビルダー用レイアウト: 記入欄の表示幅は通常ページと同じ（main の max-w-3xl 相当）を確保し、
// 元は余白だった領域をプロパティ欄が使う（全体は main 構造のまま、builder 画面だけ広い main）。
const tenant = useCurrentTenant()
const supabase = useSupabaseClient()
const user = useSupabaseUser()
const { busy, login } = useGoogleLogin()

async function logout() {
  await supabase.auth.signOut()
  await navigateTo('/')
}
</script>

<template>
  <div class="min-h-screen bg-gray-50">
    <header class="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-gray-200 bg-white px-4 py-2">
      <NuxtLink to="/" class="font-semibold">hinogakuforms</NuxtLink>
      <template v-if="tenant">
        <span class="text-sm text-gray-600">{{ tenant.brand_name }}</span>
        <img v-if="tenant.brand_icon_url" :src="tenant.brand_icon_url" alt="" class="h-5 w-5 rounded">
        <NuxtLink :to="`/t/${tenant.slug}/`" class="btn">フォーム一覧</NuxtLink>
        <NuxtLink to="/select-tenant" class="btn">テナント変更</NuxtLink>
      </template>
      <button v-if="user" class="btn ml-auto" @click="logout">ログアウト</button>
      <button v-else class="btn ml-auto" :disabled="busy" @click="login">ログイン</button>
    </header>
    <main class="mx-auto w-full max-w-[76rem] p-5">
      <slot />
    </main>
  </div>
</template>
