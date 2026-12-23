<script setup lang="ts">
// Nuxt のエラーページ（404 など）。auth middleware を通らない未知のパス（打ち間違い URL など）は
// ここに落地する。存在の有無など内部情報を漏らさない一般的な文言にする。
// 回答 URL（/t/<テナントslug>/f/<フォームcode>）の打ち間違いでコード部分が不正でも、
// 形式が合っていれば記入画面側で「フォームが見つかりません」と案内される（二重にはならない）。
const props = defineProps<{ statusCode?: number; message?: string }>()
</script>

<template>
  <div>
    <h1 class="mb-2 text-xl font-semibold">ページが見つかりません</h1>
    <p class="mb-4 text-sm text-gray-600">
      お探しのページは存在しないか、アドレスが誤っています。
      申込みの回答リンクは「/t/&lt;テナント名&gt;/f/&lt;フォームコード&gt;」の形式です。
    </p>
    <NuxtLink to="/" class="btn">トップへ戻る</NuxtLink>
  </div>
</template>