<script setup lang="ts">
// 条件ピッカー（項目の表示条件・必須条件、枠自体の表示条件で共通）。条件元を選ぶ select + 選択肢値のチェック。
// 書式は `key=値1,値2`（key だけ = 中間状態。評価では条件なし扱い）。
import type { OptionItem } from '#shared/schema'

const props = defineProps<{
  cond: string
  sources: Array<{ key: string; label: string }>
  options: OptionItem[]
  label?: string
}>()
const emit = defineEmits<{ (e: 'update:cond', value: string): void }>()

const parsed = computed(() => {
  const [k, v] = (props.cond ?? '').split('=')
  return { key: (k ?? '').trim(), vals: (v ?? '').split(',').map((x) => x.trim()).filter(Boolean) }
})

/** 条件元の選択肢値 */
function valueOptions(key: string): Array<{ value: string; label: string }> {
  return props.options.filter((o) => o.itemKey === key).map((o) => ({ value: o.value, label: o.label }))
}

function setKey(key: string) {
  emit('update:cond', key ? `${key}=${parsed.value.vals.join(',')}` : '')
}
function toggleVal(v: string) {
  if (!parsed.value.key) return
  const vals = parsed.value.vals.includes(v) ? parsed.value.vals.filter((x) => x !== v) : [...parsed.value.vals, v]
  emit('update:cond', `${parsed.value.key}=${vals.join(',')}`)
}
</script>

<template>
  <div>
    <div class="text-xs text-gray-500">{{ props.label ?? '条件' }}</div>
    <select class="field-input mt-1" :value="parsed.key" @change="setKey(($event.target as HTMLSelectElement).value)">
      <option value="">条件なし</option>
      <option v-for="s in props.sources" :key="s.key" :value="s.key">{{ s.label }}</option>
    </select>
    <div v-if="parsed.key" class="mt-1 flex flex-wrap gap-2">
      <label v-for="o in valueOptions(parsed.key)" :key="o.value" class="flex items-center gap-1 text-xs">
        <input type="checkbox" class="accent-indigo-600" :checked="parsed.vals.includes(o.value)" @change="toggleVal(o.value)">
        {{ o.label }}
      </label>
      <span v-if="!valueOptions(parsed.key).length" class="text-xs text-gray-400">（この項目に選択肢がありません）</span>
    </div>
  </div>
</template>
