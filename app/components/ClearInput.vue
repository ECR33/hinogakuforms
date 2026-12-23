<script setup lang="ts">
// clearable なテキスト入力欄。値があれば ✕ でその場消去（空にできる）。rows>0ならtextarea。
// クラス（width 等）はラッパー div に適用される（入力欄は w-full）。カード内でもカード選択にならないよう click を止める。
// label 指定なら入力欄の上に常時表示ラベル（placeholder は入力後に見えなくなるため、用途が分かる常時ラベルを併用できる）。
const props = defineProps<{
  modelValue: string
  placeholder?: string
  /** 入力欄の上に表示する常時ラベル */
  label?: string
  /** 行数。0 または未指定なら一行 input */
  rows?: number
}>()
const emit = defineEmits<{ (e: 'update:modelValue', value: string): void }>()

const multiline = computed(() => (props.rows ?? 0) > 0)
function onInput(v: string) { emit('update:modelValue', v) }
function clear() { emit('update:modelValue', '') }
</script>

<template>
  <div @click.stop>
    <label v-if="props.label" class="field-label">{{ props.label }}</label>
    <div class="relative">
      <textarea
        v-if="multiline"
        class="field-input pr-7"
        :rows="props.rows"
        :placeholder="props.placeholder"
        :value="props.modelValue"
        @input="onInput(($event.target as HTMLTextAreaElement).value)"
      ></textarea>
      <input
        v-else
        class="field-input pr-7"
        :placeholder="props.placeholder"
        :value="props.modelValue"
        @input="onInput(($event.target as HTMLInputElement).value)"
      >
      <button
        v-if="props.modelValue"
        class="absolute right-1.5 cursor-pointer rounded px-1 text-xs text-gray-400 transition-colors hover:text-red-600"
        :class="multiline ? 'top-1.5' : 'top-1/2 -translate-y-1/2'"
        :title="'内容を消す'"
        :aria-label="'内容を消す'"
        @click="clear"
      >✕</button>
    </div>
  </div>
</template>
