<script setup lang="ts">
import type { LayoutField } from '#shared/layout'
import type { OptionItem } from '#shared/schema'
import { condHolds, optionsFor, parseCond } from '#shared/schema'

const props = defineProps<{
  field: LayoutField
  options: OptionItem[]
  /** 現在の回答（submission 側）。繰り返し項目の条件はこれ（本体）を評価する */
  root: Record<string, unknown>
  value: unknown
  /** 編集画面のカード用: ラベルをカード上の入力欄に移すのでプレビューのラベルは描かない */
  hideLabel?: boolean
}>()
const emit = defineEmits<{ (e: 'update', value: unknown): void }>()

const item = props.field.item
// 見せ方は layout が確定した `field.control`（type 別の既定を埋めた値）で選ぶ。生の `item.control` 列だと radio/checkboxes の既定が効かない
const control = props.field.control
const opts = optionsFor(props.options, item.key)

const cond = parseCond(item.visibleIf)
const visible = computed(() => !cond || condHolds(cond, props.root))
const required = computed(() => item.required || (item.requiredIf ? condHolds(parseCond(item.requiredIf), props.root) : false))

function val(): unknown { return props.value }
function set(v: unknown) { emit('update', v) }

function toggleOpt(v: string) {
  const arr = Array.isArray(props.value) ? [...(props.value as string[])] : []
  const i = arr.indexOf(v)
  if (i < 0) arr.push(v)
  else arr.splice(i, 1)
  set(arr)
}

/** 記入欄を持たないテキスト表示（説明だけのカード）。見出し付きの section はセクション見出し側で描画される */
const isTextCard = item.type === 'section'
const noteText = item.type === 'section' ? item.help : ''
</script>

<template>
  <div v-if="visible" class="mb-3" :data-key="item.key">
    <p v-if="isTextCard" class="my-1 whitespace-pre-line text-sm text-gray-600">{{ noteText }}</p>

    <template v-else>
      <label v-if="!props.hideLabel" class="field-label">{{ item.label }}<span v-if="required" class="req-mark">*</span></label>
      <p v-if="item.help" class="mb-1 text-xs text-gray-500">{{ item.help }}</p>

      <textarea v-if="item.type === 'textarea'" class="field-input" rows="3" :placeholder="item.placeholder" :value="String(val() ?? '')" @input="set($event.target.value)"></textarea>
      <input v-else-if="item.type === 'number'" class="field-input" type="number" :placeholder="item.placeholder" :value="String(val() ?? '')" @input="set($event.target.value)">
      <input v-else-if="item.type === 'date'" class="field-input" type="date" :value="String(val() ?? '')" @input="set($event.target.value)">
      <input v-else-if="item.type === 'time'" class="field-input" type="time" :value="String(val() ?? '')" @input="set($event.target.value)">
      <input v-else-if="item.type === 'email'" class="field-input" type="email" :placeholder="item.placeholder" :value="String(val() ?? '')" @input="set($event.target.value)">
      <input v-else-if="item.type === 'tel'" class="field-input" type="tel" :placeholder="item.placeholder" :value="String(val() ?? '')" @input="set($event.target.value)">

      <select v-else-if="control === 'dropdown' || item.type === 'select'" class="field-input" :value="String(val() ?? '')" @change="set($event.target.value || undefined)">
        <option value="" disabled>選択してください</option>
        <option v-for="o in opts" :key="o.value" :value="o.value">{{ o.label }}</option>
      </select>

      <div v-else-if="control === 'radio'" class="flex flex-wrap gap-3">
        <label v-for="o in opts" :key="o.value" class="flex items-center gap-1 text-sm">
          <input type="radio" class="accent-indigo-600" :checked="val() === o.value" @change="set(o.value)"> {{ o.label }}
        </label>
      </div>

      <div v-else-if="control === 'checkboxes' || control === 'chips'" class="flex flex-wrap gap-3">
        <label v-for="o in opts" :key="o.value" class="flex items-center gap-1 text-sm">
          <input type="checkbox" class="accent-indigo-600" :checked="(val() as string[] | undefined ?? []).includes(o.value)" @change="toggleOpt(o.value)"> {{ o.label }}
        </label>
      </div>

      <input v-else class="field-input" :placeholder="item.placeholder" :value="String(val() ?? '')" @input="set($event.target.value)">
    </template>
  </div>
</template>
