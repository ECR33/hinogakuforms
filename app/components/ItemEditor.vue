<script setup lang="ts">
// 選択項目のプロパティ欄（右側固定）。カードはサイズ変わらず、ここにその場編集が出る。
import type { FormItem, OptionItem } from '#shared/schema'
import { KEY_PATTERN, moveOption } from '#shared/schema'

const props = defineProps<{
  item: FormItem
  options: OptionItem[]
  condSources: Array<{ key: string; label: string }>
}>()
const emit = defineEmits<{ close: []; scope: ['submission' | 'repeat']; 'value-renamed': [{ itemKey: string; oldVal: string; newVal: string }]; 'key-renamed': [{ oldKey: string; newKey: string }] }>()

const TYPE_LABELS: Record<string, string> = {
  text: '一行テキスト', textarea: '複数行', number: '数値', email: 'メール', tel: '電話', date: '日付', time: '時刻',
  select: '選択', radio: 'ラジオ', checkbox: 'チェックボックス', multiopts: '多選択', section: '見出し・説明',
}
/** 見出し・説明カード = 記入欄を持たない表示テキスト（label=見出し、help=説明）。シートには何も書き込まない */
const isTextCard = computed(() => props.item.type === 'section')
const CONTROL_CHOICES: Record<string, string[]> = {
  text: ['', 'inline'], textarea: ['', 'inline'], number: ['', 'inline'], email: ['', 'inline'], tel: ['', 'inline'],
  date: ['', 'inline'], time: ['', 'inline'],
  select: ['', 'dropdown', 'chips'], radio: ['', 'radio', 'chips'], checkbox: ['', 'checkboxes', 'chips'], multiopts: ['', 'checkboxes', 'chips'],
}

// 条件の編集は CondPicker（項目の表示/必須条件と枠の表示条件で共通）

function optsOf(itemKey: string) {
  return props.options.filter((o) => o.itemKey === itemKey)
}
/** この項目の兄弟選択肢（表示順＝配列順）。v-for と ▲▼ の端判定に使う */
const siblings = computed(() => optsOf(props.item.key))
/** 並び替え: 同じ項目の選択肢の中で1つ上/下へ（moveOption が配列の位置を入れ替え、order も新しい並びに更新） */
function moveChoice(o: OptionItem, dir: -1 | 1) {
  moveOption(props.options, o, dir)
}
function addOption(itemKey: string) {
  // 新規選択肢は登録値=見える値の同値で追加（連動モードなら以降の入力が両方に反映される）
  props.options.push({ itemKey, order: optsOf(itemKey).length + 1, value: `value${optsOf(itemKey).length + 1}`, label: `value${optsOf(itemKey).length + 1}`, note: '', default: false })
}
// 選択肢の編集: 登録値と見える値が同じなら入力欄は1つでよい（打ち込んだ値を両方へ反映）。
// 「見える値を別に編集」にチェックしたときだけ label 用の入力欄を出す。
// 初期値: label が value と違う選択肢が1つでもあれば分離済みとみなす（ラベル欄を表示）
const separateLabels = ref(optsOf(props.item.key).some((o) => o.label !== o.value))
/** blur ベースの改名通知: フォーカス時の値と blur 時の値を比べ、違えば親へ通知 →
 *  この値を参照する条件（frame_if/visible_if/required_if）をまとめて連動更新する。
 *  keystroke ごとだと「一旦クリアして再入力」の空値で条件が消えるため、編集は1回（blur）だけ通知 */
let focusOpt: OptionItem | null = null
let focusVal = ''
function onFocus(o: OptionItem) { focusOpt = o; focusVal = o.value }
function onBlur(o: OptionItem) {
  if (focusOpt !== o) return
  if (focusVal !== o.value) emit('value-renamed', { itemKey: o.itemKey, oldVal: focusVal, newVal: o.value })
  focusOpt = null
}
// key の書式は保存前に即時可視化（key は内部 ID: 半角小文字・英数_ のみ。日本語は label / 保存列名 へ）
const keyValid = computed(() => KEY_PATTERN.test(props.item.key))
/** システム欄（確認メールの宛先）: key `mail`・保存列名「メール」は固定。
 *  mailValueOf（宛先）とレート制限（key 'mail'）がこれに依存するため、ビルダーが自動用意・自動整える */
const isMailItem = computed(() => props.item.key === 'mail')
/** blur ベースの key 改名通知（value-renamed と同じ流儀）: 親側で options の item_key と
 *  条件（frame_if/visibleIf/requiredIf）の参照をまとめて連動更新する */
let focusKey = ''
function onFocusKey() { focusKey = props.item.key }
function onBlurKey() {
  if (focusKey && focusKey !== props.item.key) emit('key-renamed', { oldKey: focusKey, newKey: props.item.key })
  focusKey = ''
}
/** 連動: 登録値=見える値なら入力を入力値の両方へ */
function setValueLabel(o: OptionItem, v: string) { o.value = v; o.label = v }
/** 分離モード: 登録値のみ編集（ラベルは据え置き） */
function setSplitValue(o: OptionItem, v: string) { o.value = v }
function removeOption(o: OptionItem) { props.options.splice(props.options.indexOf(o), 1) }
function setDefault(o: OptionItem) {
  props.options.forEach((x) => { if (x.itemKey === o.itemKey) x.default = false })
  o.default = true
}

function setMinMax(field: 'min' | 'max', raw: string) {
  props.item[field] = raw === '' ? null : Number(raw)
}
function setScope(scope: 'submission' | 'repeat') {
  if (props.item.scope === scope) return
  emit('scope', scope) // 区画整理（index が変わる）は親側で処理
}
</script>

<template>
  <div class="card sticky top-4 max-h-[calc(100vh-2rem)] overflow-y-auto transition-colors max-sm:sticky max-sm:max-h-[45vh]">
    <div class="mb-2 flex flex-wrap items-center gap-2 border-b border-gray-200 pb-1">
      <span class="text-sm font-semibold">{{ item.label }}</span>
      <span class="rounded bg-gray-100 px-1.5 py-0.5 font-mono text-xs text-gray-500">{{ item.key }}</span>
      <span class="rounded bg-gray-100 px-1.5 py-0.5 text-xs text-gray-500">{{ item.scope === 'repeat' ? '繰り返し枠' : (item.group ? '本体枠' : '本体') }}</span>
      <button class="ml-auto text-xs text-gray-400 hover:text-gray-600" @click="emit('close')">閉じる</button>
    </div>

    <div class="grid grid-cols-2 gap-2 text-sm max-sm:grid-cols-1">
      <label class="flex items-center gap-2 col-span-2 max-sm:col-span-1"><span class="w-20 text-xs text-gray-500">{{ isTextCard ? '見出し' : 'ラベル' }}</span><ClearInput class="flex-1" v-model="item.label" /></label>
      <label v-if="isTextCard" class="flex items-start gap-2 col-span-2 max-sm:col-span-1"><span class="w-20 text-xs text-gray-500">説明</span>
        <ClearInput class="flex-1" :rows="3" v-model="item.help" placeholder="見出しの下・続く入力欄の説明（改行そのまま表示。空なら見出しのみ）"></ClearInput>
      </label>
      <label class="flex items-center gap-2 col-span-2 max-sm:col-span-1"><span class="w-20 text-xs text-gray-500">key</span>
        <input class="field-input flex-1 font-mono" :class="isMailItem ? 'bg-gray-100 text-gray-500' : (keyValid ? '' : 'border-red-400 bg-red-50')" :value="item.key" :readonly="isMailItem"
               @input="item.key = ($event.target as HTMLInputElement).value" @focus="onFocusKey()" @blur="onBlurKey()" /></label>
      <p v-if="!keyValid && !isMailItem" class="col-span-2 text-xs text-red-600">key は半角英小文字・数字・_（英字始まり）の内部 ID のみ使用可（例: shozoku）。日本語が必要な場合は「ラベル」または「保存列名」を入力してください。改名時は選択肢・条件の参照も自動で連動更新されます。</p>
      <p v-if="isMailItem" class="col-span-2 text-xs text-indigo-600">確認メールの宛先としてシステムが使う欄です。key（mail）と保存列名（「メール」＝固定列に統合）は固定。ラベル・help などは編集できます。</p>
      <label v-if="!isTextCard" class="flex items-center gap-2 col-span-2 max-sm:col-span-1"><span class="w-20 text-xs text-gray-500">保存列名</span>
        <input v-if="isMailItem" class="field-input flex-1 font-mono bg-gray-100 text-gray-500" :value="item.column" readonly />
        <ClearInput v-else class="flex-1 font-mono" v-model="item.column" /></label>
      <label class="flex items-center gap-2"><span class="w-20 text-xs text-gray-500">型</span>
        <select class="field-input" v-model="item.type" :disabled="isMailItem"><option v-for="[t, l] in Object.entries(TYPE_LABELS)" :key="t" :value="t">{{ l }}</option></select>
      </label>
      <label v-if="!isTextCard" class="flex items-center gap-2"><span class="w-20 text-xs text-gray-500">横幅</span>
        <select class="field-input" v-model="item.span"><option value="">全幅</option><option value="1">狭い</option><option value="2">半幅</option><option value="3">全幅（明示）</option></select>
      </label>
      <label v-if="!isTextCard" class="flex items-center gap-2"><span class="w-20 text-xs text-gray-500">見せ方</span>
        <select class="field-input" v-model="item.control">
          <option v-for="c in (CONTROL_CHOICES[item.type] ?? [''])" :key="c" :value="c">{{ c === '' ? '既定' : c }}</option>
        </select>
      </label>
      <label class="flex items-center gap-2"><span class="w-20 text-xs text-gray-500">区画</span>
        <select class="field-input" :value="item.scope" @change="setScope(($event.target as HTMLSelectElement).value as 'submission' | 'repeat')">
          <option value="submission">本体</option><option value="repeat">繰り返し枠</option>
        </select>
      </label>
      <label v-if="!isTextCard && item.scope === 'repeat'" class="flex items-center gap-2 col-span-2 max-sm:col-span-1"><span class="w-20 text-xs text-gray-500">枠名(group)</span><ClearInput class="flex-1" v-model="item.group" /></label>
      <label v-if="!isTextCard" class="flex items-center gap-2"><span class="w-20 text-xs text-gray-500">必須</span><input type="checkbox" class="accent-indigo-600" v-model="item.required" :disabled="isMailItem"></label>
      <label class="flex items-center gap-2"><span class="w-20 text-xs text-gray-500">有効</span><input type="checkbox" class="accent-indigo-600" v-model="item.enabled" :disabled="isMailItem"></label>
      <label v-if="!isTextCard" class="flex items-center gap-2 col-span-2 max-sm:col-span-1"><span class="w-20 text-xs text-gray-500">help</span>
        <ClearInput class="flex-1" v-model="item.help" /></label>
      <label v-if="!isTextCard" class="flex items-center gap-2 col-span-2 max-sm:col-span-1"><span class="w-20 text-xs text-gray-500">placeholder</span><ClearInput class="flex-1" v-model="item.placeholder" /></label>
      <label v-if="!isTextCard" class="flex items-center gap-2"><span class="w-20 text-xs text-gray-500">min</span><input class="field-input" type="number" :value="item.min ?? ''" @input="setMinMax('min', ($event.target as HTMLInputElement).value)"></label>
      <label v-if="!isTextCard" class="flex items-center gap-2"><span class="w-20 text-xs text-gray-500">max</span><input class="field-input" type="number" :value="item.max ?? ''" @input="setMinMax('max', ($event.target as HTMLInputElement).value)"></label>
      <label v-if="!isTextCard" class="flex items-center gap-2 col-span-2 max-sm:col-span-1"><span class="w-20 text-xs text-gray-500">pattern</span><ClearInput class="flex-1 font-mono" v-model="item.pattern" /></label>
    </div>

    <div class="mt-3 grid grid-cols-2 gap-3 border-t border-gray-200 pt-2 text-sm max-sm:grid-cols-1">
      <CondPicker
        v-for="field in isTextCard ? ['visibleIf'] : ['visibleIf', 'requiredIf']"
        :key="field"
        :cond="item[field]"
        :sources="condSources"
        :options="options"
        :label="field === 'visibleIf' ? '表示条件' : '必須条件'"
        @update:cond="item[field] = $event"
      />
    </div>

    <div v-if="['select', 'radio', 'checkbox', 'multiopts'].includes(item.type)" class="mt-3 border-t border-gray-200 pt-2">
      <div class="mb-1 flex flex-wrap items-center gap-2">
        <span class="text-xs text-gray-500">選択肢（登録値 / 見える値）</span>
        <label class="flex items-center gap-1 text-xs text-gray-500"><input type="checkbox" class="accent-indigo-600" v-model="separateLabels">見える値を別に編集</label>
      </div>
      <div v-for="(o, oi) in siblings" :key="oi" class="mt-1 flex flex-wrap items-center gap-1">
        <!-- 並び替え: 1つ上/下へ（端では無効化）。moveOption が配列の位置を入れ替える -->
        <button class="text-xs text-gray-500 hover:text-indigo-600 disabled:opacity-50 disabled:cursor-not-allowed" :disabled="oi === 0" @click="moveChoice(o, -1)" title="一つ上へ">▲</button>
        <button class="text-xs text-gray-500 hover:text-indigo-600 disabled:opacity-50 disabled:cursor-not-allowed" :disabled="oi === siblings.length - 1" @click="moveChoice(o, 1)" title="一つ下へ">▼</button>
        <!-- 連動（既定）: 入力欄は1つ。打ち込んだ値が登録値と見える値の両方に入る（同じ値を2回打たない） -->
        <input v-if="!separateLabels" class="field-input flex-1 font-mono" :value="o.value" @input="setValueLabel(o, ($event.target as HTMLInputElement).value)" @focus="onFocus(o)" @blur="onBlur(o)">
        <template v-else>
          <input class="field-input w-24 font-mono" :value="o.value" @input="setSplitValue(o, ($event.target as HTMLInputElement).value)" @focus="onFocus(o)" @blur="onBlur(o)">
          <input class="field-input w-28" v-model="o.label">
        </template>
        <label class="flex items-center gap-1 text-xs text-gray-500">既定<input type="radio" class="accent-indigo-600" :checked="o.default" @change="setDefault(o)"></label>
        <button class="text-xs text-gray-400 hover:text-red-600" @click="removeOption(o)">✕</button>
      </div>
      <button class="row-btn mt-1" @click="addOption(item.key)">+ 追加</button>
    </div>
  </div>
</template>
