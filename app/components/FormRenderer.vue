<script setup lang="ts">
import type { CompiledLayout, LayoutUnit } from '#shared/layout'
import type { FormMeta, OptionItem } from '#shared/schema'
import { condHolds, parseCond } from '#shared/schema'

const props = defineProps<{
  layout: CompiledLayout
  options: OptionItem[]
  meta: FormMeta
  payload: Record<string, unknown>
  repeats: Record<string, unknown>[]
}>()

// クラス文字列はリテラル固定（Tailwind の内容検出に動的生成は引っ掛からない）
// スマホ（max-sm）はグリッドが1列になる。col-span-3 等を1列グリッドに付けると
// 暗黙列が生成されて幅が崩れる（半幅が1:3 に見える）ため、スマホでは col-span-1 に戻す
const SPAN_CLASSES: Record<number, string> = {
  2: 'col-span-2 max-sm:col-span-1',
  3: 'col-span-3 max-sm:col-span-1',
  6: 'col-span-6 max-sm:col-span-1',
}

/** 枠(row.block)に属する行の、repeats 配列全体のインデックス */
function blockRowIndices(title: string): number[] {
  return props.repeats
    .map((r, i) => (String(r.block ?? '') === title ? i : -1))
    .filter((i) => i >= 0)
}

/** 枠（繰り返し枠・本体枠）自体の表示: `frame_if.枠名` の条件が成立 + 枠内に表示される項目が1つ以上（全項目が visible_if で消えるなら空の枠にならない）。
 *  入れ子の繰り返し枠（layout の unit.parent = 親の出し分け枠名）は親枠の表示にも追従する — 親が非表示（または定義に無い）ならこの枠も非表示 */
function unitVisible(u: LayoutUnit): boolean {
  if (u.kind === 'section') return true
  if (u.parent) {
    const p = props.layout.units.find((x) => x.kind === 'frame' && x.title === u.parent)
    if (!p || !unitVisible(p)) return false
  }
  const cond = parseCond(u.visibleIf)
  if (cond && !condHolds(cond, props.payload)) return false
  return u.fields.some((f) => {
    const c = parseCond(f.item.visibleIf)
    return !c || condHolds(c, props.payload)
  })
}
function addRow(title: string) {
  if (props.meta.maxRepeatRows !== null && props.repeats.length >= props.meta.maxRepeatRows) return
  props.repeats.push({ block: title })
}
function removeRow(i: number) {
  props.repeats.splice(i, 1)
}
</script>

<template>
  <div>
    <!-- units: 本体セクション・繰り返し枠・本体枠（出し分け枠）が項目順で交互に出現する（枠は本体流れの中に自由に配置される） -->
    <template v-for="(u, ui) in layout.units" :key="ui">
      <!-- 繰り返し枠: 枠自体の条件（meta の `frame_if.枠名`）が成立しないなら見出し・行・追加ボタンともに出ない。セクション描画にフォールバックしない（v-else-if で区別） -->
      <template v-if="u.kind === 'repeat'">
        <template v-if="unitVisible(u)">
          <h3 class="section-heading mt-4">{{ u.title || '繰り返し' }}</h3>
          <div v-for="i in blockRowIndices(u.title)" :key="i" class="relative mb-3 rounded border border-gray-200 bg-white p-3">
            <button
              v-if="blockRowIndices(u.title).length > 1"
              class="absolute right-2 top-2 text-xs text-gray-500 hover:text-red-600"
              @click="removeRow(i)"
            >行を削除</button>
            <div class="grid grid-cols-6 gap-3 max-sm:grid-cols-1">
              <div v-for="f in u.fields" :key="f.item.key" :class="SPAN_CLASSES[f.cols] ?? SPAN_CLASSES[6]">
                <FormField
                  :field="f"
                  :options="props.options"
                  :root="props.payload"
                  :value="repeats[i][f.item.key]"
                  @update="(v: unknown) => { repeats[i][f.item.key] = v }"
                />
              </div>
            </div>
          </div>
          <button
            v-if="(u.maxRows === null || blockRowIndices(u.title).length < u.maxRows) && (meta.maxRepeatRows === null || repeats.length < meta.maxRepeatRows)"
            class="btn"
            @click="addRow(u.title)"
          >{{ u.title ? u.title + 'の行を追加' : '行を追加' }}</button>
        </template>
      </template>
      <template v-else-if="u.kind === 'frame'">
        <!-- 本体枠（出し分け枠）: `frame_if.枠名` が成立しないなら枠丸ごと（見出し・項目）が出ない。
             非表示の項目は検証も保存もされない（サーバ側 answers.validateSubmission が同じ条件で落とす） -->
        <template v-if="unitVisible(u)">
          <h3 class="section-heading mt-4">{{ u.title }}</h3>
          <div class="mb-3 grid grid-cols-6 gap-3 max-sm:grid-cols-1 rounded border border-gray-200 bg-white p-3">
            <div v-for="f in u.fields" :key="f.item.key" :class="SPAN_CLASSES[f.cols] ?? SPAN_CLASSES[6]">
              <FormField
                :field="f"
                :options="props.options"
                :root="props.payload"
                :value="props.payload[f.item.key]"
                @update="(v: unknown) => { props.payload[f.item.key] = v }"
              />
            </div>
          </div>
        </template>
      </template>
      <template v-else-if="u.kind === 'section'">
        <!-- 見出し・説明カード: 見出しは h3 相当、説明はその下に複数行テキスト（続く入力欄の説明） -->
        <h3 v-if="u.title" class="section-heading mt-4">{{ u.title }}</h3>
        <p v-if="u.help" class="mb-2 whitespace-pre-line text-sm text-gray-600">{{ u.help }}</p>
        <div class="grid grid-cols-6 gap-3 max-sm:grid-cols-1">
          <div v-for="f in u.fields" :key="f.item.key" :class="SPAN_CLASSES[f.cols] ?? SPAN_CLASSES[6]">
            <FormField
              :field="f"
              :options="props.options"
              :root="props.payload"
              :value="props.payload[f.item.key]"
              @update="(v: unknown) => { props.payload[f.item.key] = v }"
            />
          </div>
        </div>
      </template>
    </template>
  </div>
</template>
