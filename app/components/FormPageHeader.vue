<script setup lang="ts">
// 記入画面の上部3段（タイトル / 説明・注意書き / 締切）。公開画面とプレビューで同じ表示になる共用ブロック。
// description は旧 form_note と統合（記入画面上部の自由記述＝説明・注意事項）。改行はそのまま表示する。
const props = defineProps<{
  title: string
  description: string
  deadline: string
}>()
</script>

<template>
  <div>
    <h1 class="mb-1 text-xl font-semibold">{{ props.title }}</h1>
    <p v-if="props.description" class="mb-2 whitespace-pre-line rounded border border-gray-200 bg-gray-100 p-2 text-sm text-gray-700">{{ props.description }}</p>
    <div v-if="props.deadline || $slots.right" class="mb-2 flex items-center gap-2 text-xs text-gray-500">
      <span v-if="props.deadline">締切: {{ props.deadline }}</span>
      <!-- 右寄せ余白（ml-auto）: 公開画面は「申込みの訂正」などの控えめ導線をここに入れる -->
      <span class="ml-auto"><slot name="right" /></span>
    </div>
  </div>
</template>