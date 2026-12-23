// 回答シートの行組み立てと表示復元（echo: 完了画面・確認メール本文の基）。
// design.md §2: submission 固定ヘッダー5列、repeats 固定ヘッダー4列。

import type { FormItem, OptionItem } from './schema'
import { dataColumns, headerColumns, optionsFor, parseCond, condHolds, repeatBlock, REPEAT_FIXED, SUBMISSION_FIXED } from './schema'

export { SUBMISSION_FIXED, REPEAT_FIXED }

/** 繰り返し行の枠名（row.block。未指定なら名前なしの既定枠） */
export function rowBlock(row: Record<string, unknown>): string {
  const b = row.block ?? row['ブロック']
  return typeof b === 'string' && b ? b : ''
}

/** `submission` タブのヘッダー行（固定列 + 有効な項目のデータ列。固定名と同名の項目列は統合） */
export function submissionHeader(items: FormItem[]): string[] {
  return headerColumns(items, 'submission', SUBMISSION_FIXED)
}

/** `repeats` タブのヘッダー行 */
export function repeatHeader(items: FormItem[]): string[] {
  return headerColumns(items, 'repeat', REPEAT_FIXED)
}

/** 正規化値(values)を列名で並べた submission 行の値配列を作る */
export function submissionRowCells(values: Record<string, unknown>, items: FormItem[]): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const item of items) {
    if (item.scope !== 'submission' || item.enabled === false) continue
    if (item.type === 'section') continue
    const v = values[item.key]
    out[item.column || item.key] = v ?? ''
  }
  return out
}

/** 繰り返し行ごとの列名値配列（その枠の項目のみ書き、他枠の列は空） */
export function repeatRowCells(row: Record<string, unknown>, items: FormItem[]): Record<string, unknown> {
  const out: Record<string, unknown> = { ブロック: rowBlock(row) }
  const rb = rowBlock(row)
  for (const item of items) {
    if (item.scope !== 'repeat' || item.enabled === false) continue
    if (item.type === 'section') continue
    if (repeatBlock(item) !== rb) continue
    out[item.column || item.key] = row[item.key] ?? ''
  }
  return out
}

/** 登録値 → 見える値（label）の復元 */
export function optionLabel(options: OptionItem[], itemKey: string, value: unknown): string {
  if (value === undefined || value === null || value === '') return ''
  const o = optionsFor(options, itemKey).find((x) => x.value === String(value))
  return o ? o.label : String(value)
}

export interface EchoLine {
  label: string
  text: string
}

/** 保存/送信された正規化値から「記入内容」の表示を作る（ラベル表示・選択肢は label を使う） */
export function buildEcho(items: FormItem[], options: OptionItem[], values: Record<string, unknown>): EchoLine[] {
  const lines: EchoLine[] = []
  for (const item of items) {
    if (item.enabled === false || item.scope !== 'submission') continue
    if (item.type === 'section') continue
    const cond = parseCond(item.visibleIf)
    if (cond && !condHolds(cond, values)) continue
    const v = values[item.key]
    let text = ''
    if (Array.isArray(v)) {
      text = v.map((x) => optionLabel(options, item.key, x)).join('・')
    } else if (item.type === 'select' || item.type === 'radio') {
      text = optionLabel(options, item.key, v)
    } else {
      text = v === undefined || v === null ? '' : String(v)
    }
    if (text) lines.push({ label: item.label, text })
  }
  return lines
}

export interface RepeatEcho {
  /** ブロック名+ブロック内連番（例: 参加者1・子ども2） */
  label: string
  lines: EchoLine[]
}

/** 繰り返し行の表示復元。条件は本体(root)の値を評価する契約。行の枠に属する項目のみ表示 */
export function buildRepeatEcho(items: FormItem[], options: OptionItem[], rows: Record<string, unknown>[], root: Record<string, unknown>): RepeatEcho[] {
  const seq: Record<string, number> = {}
  return rows.map((row) => {
    const block = rowBlock(row)
    seq[block] = (seq[block] ?? 0) + 1
    const lines: EchoLine[] = []
    for (const item of items) {
      if (item.enabled === false || item.scope !== 'repeat') continue
      if (item.type === 'section') continue
      if (repeatBlock(item) !== block) continue
      const cond = parseCond(item.visibleIf)
      if (cond && !condHolds(cond, root)) continue
      lines.push({ label: item.label, text: optionLabel(options, item.key, row[item.key]) })
    }
    return { label: `${block}${seq[block]}`, lines }
  })
}

/** 保存済み行（列名値）+ 定義から本文を再構築する（再送用）。header は submissionHeader の順 */
export function echoFromRow(header: string[], cells: Record<string, unknown>, items: FormItem[], options: OptionItem[]): EchoLine[] {
  const lines: EchoLine[] = []
  for (const item of items) {
    if (item.enabled === false || item.scope !== 'submission') continue
    if (item.type === 'section') continue
    const col = item.column || item.key
    if (!header.includes(col)) continue
    const raw = cells[col]
    const v = Array.isArray(raw) ? raw.map((x) => optionLabel(options, item.key, x)).join('・')
      : (item.type === 'select' || item.type === 'radio') ? optionLabel(options, item.key, raw)
      : raw === undefined || raw === null ? '' : String(raw)
    // 空値はスキップ（buildEcho と揃える）。非表示枠の項目など保存されない項目は本文にも出ない
    if (v) lines.push({ label: item.label, text: v })
  }
  return lines
}
