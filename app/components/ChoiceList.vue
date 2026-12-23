<script setup lang="ts">
// カード内で選択肢の「見える値」を編集する（公開/プレビューで表示される部分）。
// 連動モード: 登録値=見える値なら入力した値を両方へ反映（同じ値を2回打たない — ItemEditor の連動モードと同じ規則）。
// 登録値・見える値の分離・既定などの細かい設定は設定パネル（ItemEditor）で行う。並び替え（▲▼）はここではじめられる。
import { moveOption } from '#shared/schema'
import type { FormItem, OptionItem } from '#shared/schema'

const props = defineProps<{
  item: FormItem
  options: OptionItem[]
}>()
const emit = defineEmits<{ 'value-renamed': [{ itemKey: string; oldVal: string; newVal: string }] }>()

function optsOf(itemKey: string) {
  return props.options.filter((o) => o.itemKey === itemKey)
}
/** この項目の兄弟選択肢（表示順＝配列順）。v-for と ▲▼ の端判定に使う */
const siblings = computed(() => optsOf(props.item.key))
/** 並び替え: 同じ項目の選択肢の中で1つ上/下へ（moveOption が配列の位置を入れ替え、order も新しい並びに更新） */
function moveChoice(o: OptionItem, dir: -1 | 1) {
  moveOption(props.options, o, dir)
}
/** blur ベースの改名通知: フォーカス時の値と blur 時の値を比べ、違えば親へ通知 →
 *  この値を参照する条件（frame_if/visible_if/required_if）をまとめて連動更新する。
 *  keystroke ごとに通知すると「一旦クリアして再入力」の途中の空値で条件が消えてしまうため、
 *  編集は1回（blur）だけ通知する。保存クリックは blur → click の順なので保存時には必ず同期済み。 */
let focusOpt: OptionItem | null = null
let focusVal = ''
function onFocus(o: OptionItem) { focusOpt = o; focusVal = o.value }
function onBlur(o: OptionItem) {
  if (focusOpt !== o) return
  if (focusVal !== o.value) emit('value-renamed', { itemKey: props.item.key, oldVal: focusVal, newVal: o.value })
  focusOpt = null
}
/** 連動: 登録値=見える値なら入力を入力値の両方へ。分離済みなら見える値のみ更新（登録値はパネルで編集） */
function setChoice(o: OptionItem, v: string) {
  if (o.value === o.label) { o.value = v; o.label = v }
  else { o.label = v }
}
/** 新規選択肢は登録値=見える値の同値で追加（連動なら以降の入力が両方に反映される） */
function addChoice() {
  const n = optsOf(props.item.key).length + 1
  props.options.push({ itemKey: props.item.key, order: n, value: `value${n}`, label: `value${n}`, note: '', default: false })
}
function removeChoice(o: OptionItem) {
  props.options.splice(props.options.indexOf(o), 1)
}
</script>

<template>
  <!-- カード選択（パネル.open）にならないよう click を止める（ClearInput と同じ流儀） -->
  <div class="mt-1" @click.stop>
    <div class="mb-1 text-xs text-gray-500">選択肢（見える値）</div>
    <p v-if="!optsOf(item.key).length" class="mb-1 text-xs text-gray-400">選択肢はまだありません</p>
    <div v-for="(o, oi) in siblings" :key="oi" class="mb-1 flex items-center gap-1">
      <!-- 並び替え: 1つ上/下へ（端では無効化）。moveOption が配列の位置を入れ替える -->
      <button class="text-xs text-gray-500 hover:text-indigo-600 disabled:opacity-50 disabled:cursor-not-allowed" :disabled="oi === 0" @click="moveChoice(o, -1)" title="一つ上へ">▲</button>
      <button class="text-xs text-gray-500 hover:text-indigo-600 disabled:opacity-50 disabled:cursor-not-allowed" :disabled="oi === siblings.length - 1" @click="moveChoice(o, 1)" title="一つ下へ">▼</button>
      <input class="field-input flex-1" :value="o.label" placeholder="見える値（例: 企業）" @input="setChoice(o, ($event.target as HTMLInputElement).value)" @focus="onFocus(o)" @blur="onBlur(o)" />
      <!-- 登録値と見える値が分かれている時は登録値を小さく表示（編集はパネル） -->
      <span v-if="o.value !== o.label" class="rounded bg-gray-100 px-1 font-mono text-xs text-gray-500" :title="'登録値: ' + o.value">{{ o.value }}</span>
      <button class="text-xs text-gray-400 hover:text-red-600" @click="removeChoice(o)">✕</button>
    </div>
    <button class="row-btn" @click="addChoice()">＋ 選択肢を追加</button>
  </div>
</template>