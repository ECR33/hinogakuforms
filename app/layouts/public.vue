<script setup lang="ts">
// 公開回答ページ用レイアウト（認証不要・ログインボタンなし）。回答者は会員ではないため、
// フォーム一覧・テナント変更・ログイン/ログアウトは出さない。
// ビルダーのヘッダー（default/builder.vue）と同じくテナント名＋アイコンだけを出す。
// ただし公開側から tenants を直接読めない（RLS・§5）ため、作成時・ビルダー保存時にフォーム meta へ
// スナップショットしたブランド情報（/api/form の応答）を使う。記入画面と同じリクエストなので
// useFetch のキーが一致し、ペイロードは共有される（二重取得は起きにくい）。
const route = useRoute()
const slug = String(route.params.slug ?? '')
const code = String(route.params.code ?? '')
const { data } = await useFetch('/api/form', { query: { tenant: slug, code } })

// 表示は activeData ではなくこのレイアウト自身の fetch（ヘッダーはページ本体より先に描かれるため）。
// brand_name が空（旧シートでスナップショット前）ならブランド部分は出さない。
const brandName = computed(() => String((data.value as Record<string, unknown> | undefined)?.brand_name ?? ''))
const brandIconUrl = computed(() => String((data.value as Record<string, unknown> | undefined)?.brand_icon_url ?? ''))
</script>

<template>
  <div class="min-h-screen bg-gray-50">
    <header class="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-gray-200 bg-white px-4 py-2">
      <NuxtLink to="/" class="font-semibold">hinogakuforms</NuxtLink>
      <span v-if="brandName" class="text-sm text-gray-600">{{ brandName }}</span>
      <img v-if="brandIconUrl" :src="brandIconUrl" alt="" class="h-5 w-5 rounded">
    </header>
    <main class="mx-auto w-full max-w-3xl p-5">
      <slot />
    </main>
  </div>
</template>