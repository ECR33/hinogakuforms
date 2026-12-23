// イベント複製: 元帳簿のフォーム定義（meta/form/options）を新帳簿へコピーする。
// 新フォームは status=draft・deadline 空で始まる（過去の締切は「未設定」より悪いためクリア。運営者が新しさを設定する）。
// submission/repeats には新項目構成のヘッダーだけを書く（**回答データはコピーしない** — 元フォームに属するもの）。
// 項目 key・保存列名・枠の表示条件（frame_if/frame_in）はそのまま引き継ぐ（別スプレッドシートなので元と衝突しない）。
import {
  FORM_HEADER,
  OPTIONS_HEADER,
  formRows,
  optionRows,
  metaPairs,
  parseFormRows,
  parseMeta,
  parseOptionRows,
  validateDefinition,
  zipRows,
} from '#shared/schema'
import type { FormItem, FormMeta, OptionItem } from '#shared/schema'
import { metaTabRows } from '#shared/seed'
import { repeatHeader, submissionHeader } from '#shared/rows'
import type { SheetStore } from './sheetStore'

export interface DuplicatedForm {
  meta: FormMeta
  items: FormItem[]
  options: OptionItem[]
}

/** 元帳簿の定義を読む → 検証 → 新帳簿の全タブ（meta/form/options/submission/repeats）へ書く。
 *  titleOverride があれば meta.title を上書き（カタログ行の title にも使うので返却 meta に反映済み）。
 *  呼び出し側は先に ensureSpreadsheet（アクセス確認 + 不足タブ追加）すること。 */
export async function duplicateForm(
  store: SheetStore,
  sourceId: string,
  targetId: string,
  titleOverride?: string,
): Promise<DuplicatedForm> {
  const got = await store.batchGet(sourceId, ['meta', 'form', 'options'])
  const meta = parseMeta(metaPairs(got.meta ?? []))
  const items = parseFormRows(zipRows(FORM_HEADER, got.form ?? []))
  const options = parseOptionRows(zipRows(OPTIONS_HEADER, got.options ?? []))
  // 元はすでに検証済みのはずだが、Sheets 直編集で壊れている場合に不正な定義を隣へ広めない
  const issues = validateDefinition(meta, items, options)
  if (issues.length) {
    throw new Error(`元フォームの設定が不正です: ${issues.slice(0, 5).map((i) => `${i.code}(${i.key})`).join(', ')}`)
  }

  const copy: FormMeta = { ...meta, title: titleOverride?.trim() || meta.title, status: 'draft', deadline: '' }
  await store.writeRows(targetId, 'meta', metaTabRows(copy))
  await store.writeRows(targetId, 'form', [[...FORM_HEADER], ...formRows(items)])
  await store.writeRows(targetId, 'options', [[...OPTIONS_HEADER], ...optionRows(options)])
  await store.writeRows(targetId, 'submission', [submissionHeader(items)])
  await store.writeRows(targetId, 'repeats', [repeatHeader(items)])
  return { meta: copy, items, options }
}