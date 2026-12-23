// イベント設定の読み取り: meta+form+options を batchGet → parse → validate → compileLayout。
import type { FormItem, FormMeta, OptionItem } from '#shared/schema'
import { FORM_HEADER, OPTIONS_HEADER, metaPairs, parseFormRows, parseMeta, parseOptionRows, validateDefinition, zipRows } from '#shared/schema'
import type { CompiledLayout } from '#shared/layout'
import { compileLayout } from '#shared/layout'
import type { SheetStore } from './sheetStore'

export interface CompiledForm {
  meta: FormMeta
  items: FormItem[]
  options: OptionItem[]
  layout: CompiledLayout
}

const CACHE_TTL_MS = 60_000
const cache = new Map<string, { at: number; value: CompiledForm }>()

export function invalidateFormCache(spreadsheetId: string): void {
  cache.delete(spreadsheetId)
}

async function compile(store: SheetStore, spreadsheetId: string): Promise<CompiledForm> {
  const got = await store.batchGet(spreadsheetId, ['meta', 'form', 'options'])
  const meta = parseMeta(metaPairs(got.meta ?? []))
  const items = parseFormRows(zipRows(FORM_HEADER, got.form ?? []))
  const options = parseOptionRows(zipRows(OPTIONS_HEADER, got.options ?? []))
  const issues = validateDefinition(meta, items, options)
  if (issues.length) {
    throw createError({
      statusCode: 500,
      statusMessage: `設定が不正です: ${issues.slice(0, 5).map((i) => `${i.code}(${i.key})`).join(', ')}`,
    })
  }
  return { meta, items, options, layout: compileLayout(items, options, meta.frameIfs, meta.frameParents) }
}

/** 公開用（TTL キャッシュ）。プレビューは bypass（保存直後の草稿をすぐ見せる） */
export async function readForm(store: SheetStore, spreadsheetId: string, bypassCache = false): Promise<CompiledForm> {
  if (!bypassCache) {
    const hit = cache.get(spreadsheetId)
    if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.value
  }
  const value = await compile(store, spreadsheetId)
  cache.set(spreadsheetId, { at: Date.now(), value })
  return value
}
