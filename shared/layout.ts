// レイアウトコンパイル: 定義オブジェクト → 描画指示。
// 6スパングリッド（full=6・半幅=3・狭い=2）。空は full。
// セクションの区切り: type=section の「見出し・説明」カード（label = 見出し h3、help = その下の説明。見出しが空なら説明だけのブロック = 今のセクションに続く）。
// 繰り返し枠(scope=repeat): `group` の値 = 枠名（空なら名前なしの既定枠）。枠は項目順で本体の流れの中に
// 配置される（units に交互出現）。格納は repeats タブ（code 行を QR 受付等が読む）だが、
// 目的は任意 — 参加者以外の子・保護者・物品リストなどの繰り返しにも使える。
// 本体枠（出し分け枠）: scope=submission で `group` が非 empty の項目。枠自体の表示条件（frame_if.<枠名>）で
// 枠丸ごと表示/非表示の切り替え — 選択内容により質問内容を動的に変えるフォームが作りやすい。
// 繰り返し枠と同じ仕組み（answers 側も非表示枠の項目を落とす）。

import type { FormItem, OptionItem } from './schema'
import { frameLimits, repeatBlock } from './schema'

export interface LayoutField {
  item: FormItem
  /** グリッドスパン（6スパン系） */
  cols: number
  /** 確定した見せ方（シート `control` の値、または type 別の既定 `input`/`checkboxes`） */
  control: string
}

/** 描画単位: 本体のセクション ⇄ 繰り返し枠 ⇄ 本体枠（出し分け枠）。compileLayout は項目順で units に交互に並べる */
export interface LayoutUnit {
  kind: 'section' | 'repeat' | 'frame'
  /** section: 見出し（h3 相当。空なら無見出し）。repeat/frame: 枠名（group の値） */
  title: string
  /** section: 見出しの下に書く説明（複数行可。続く入力欄の説明として機能する） */
  help: string
  fields: LayoutField[]
  /** repeat: 枠の行数上限（項目の frame_max。null = 上限なし。meta.max_repeat_rows の全枠合計も別途効く）。frame は常に null */
  maxRows: number | null
  /** repeat/frame: 枠自体の表示条件（meta の `frame_if.<枠名>`。`key=値1,値2`。空なら常時表示）。FormRenderer が payload で評価し、非表示なら枠丸ごと（見出し・項目・行・追加ボタン）を出さない */
  visibleIf: string
  /** repeat のみ: 入れ子先の出し分け枠名（meta の `frame_in.<枠名>`。空ならフォームのルート直下）。親枠が非表示ならこの枠も非表示（行も検証も保存もされない）。自身に visibleIf（frame_if）があれば両方成立で表示 */
  parent: string
}

export interface CompiledLayout {
  units: LayoutUnit[]
}

const SPAN_COLS: Record<string, number> = { '1': 2, '2': 3, '3': 6 }

export function spanCols(span: string): number {
  return SPAN_COLS[span] ?? 6
}

/** type 別の既定 control。空の `control` 列を埋める */
export function defaultControl(item: FormItem): string {
  if (item.control) return item.control
  switch (item.type) {
    case 'select': return 'dropdown'
    case 'radio': return 'radio'
    case 'checkbox':
    case 'multiopts': return 'checkboxes'
    default: return 'input'
  }
}

/** 描画する項目の並び（order 数値 → 空はシート行順）。enabled=false は除外。scope は混合のまま */
export function orderedItems(items: FormItem[]): FormItem[] {
  const visible = items.filter((i) => i.enabled !== false)
  const withOrder = visible.map((i, idx) => ({ i, idx }))
  withOrder.sort((a, b) => {
    if (a.i.order !== null && b.i.order !== null && a.i.order !== b.i.order) return a.i.order - b.i.order
    if (a.i.order !== null && b.i.order === null) return -1
    if (a.i.order === null && b.i.order !== null) return 1
    return a.idx - b.idx
  })
  return withOrder.map((x) => x.i)
}

/**
 * 描画指示を作る。`frameConds` は meta.frameIfs（枠名 → 表示条件）。枠自体の条件は unit.visibleIf に載り、
 * 評価（payload に適用）は描画側（FormRenderer）が行う。送信側も同じ条件で落とす（answers.validateSubmission —
 * 繰り返し枠は行を、本体枠は項目を）。繰り返し枠・本体枠のどちらにも同じ仕組みが効く。
 */
export function compileLayout(items: FormItem[], _options: OptionItem[], frameConds: Record<string, string> = {}, frameParents: Record<string, string> = {}): CompiledLayout {
  const ordered = orderedItems(items)
  const units: LayoutUnit[] = []
  const limits = frameLimits(items)
  let current: LayoutUnit | null = null

  const pushField = (item: FormItem) => {
    if (!current) {
      current = { kind: 'section', title: '', help: '', fields: [], maxRows: null, visibleIf: '', parent: '' }
      units.push(current)
    }
    current.fields.push({ item, cols: spanCols(item.span), control: defaultControl(item) })
  }

  for (const item of ordered) {
    if (item.scope === 'repeat') {
      // 繰り返し枠: 枠名で units にまとめる。初出の位置が枠の描画位置（同名が後方に出現なら初出の枠に合流）
      const title = repeatBlock(item)
      const field = { item, cols: spanCols(item.span), control: defaultControl(item) }
      const u = units.find((x) => x.kind === 'repeat' && x.title === title)
      if (u) u.fields.push(field)
      else {
        units.push({ kind: 'repeat', title, help: '', fields: [field], maxRows: limits[title] ?? null, visibleIf: frameConds[title] ?? '', parent: frameParents[title] ?? '' })
        current = null // 枠の後本体項目が続くなら新しいセクション（枠が区切りとして見える）
      }
      continue
    }
    if (item.group) {
      // 本体枠（出し分け枠）: group = 枠名。同名の項目は初出の枠に合流（繰り返し枠と同じ規則）。
      // 枠の表示条件（frame_if.<枠名>）は unit.visibleIf に載る — 非表示なら項目も検証も保存もされない
      const title = item.group
      const field = { item, cols: spanCols(item.span), control: defaultControl(item) }
      const u = units.find((x) => x.kind === 'frame' && x.title === title)
      if (u) u.fields.push(field)
      else {
        units.push({ kind: 'frame', title, help: '', fields: [field], maxRows: null, visibleIf: frameConds[title] ?? '', parent: '' })
        current = null // 枠の後、本体項目が続くなら新しいセクション（枠が区切りとして見える）
      }
      continue
    }
    if (item.type === 'section') {
      // 見出し・説明カード: 見出し(label)があればセクション境界（h3 + その下に説明 help）。
      // 見出しが空なら説明だけのブロックとして今のセクションに続き、続く入力欄の説明になる
      const heading = item.label.trim()
      if (heading) {
        current = { kind: 'section', title: heading, help: item.help, fields: [], maxRows: null, visibleIf: '', parent: '' }
        units.push(current)
        continue
      }
      pushField(item)
      continue
    }
    pushField(item)
  }

  return { units }
}
