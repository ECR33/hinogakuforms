// 設定保存（テナント会員）。form/options/meta をリストで丸ごと保存（検証してから適用）。
// meta.status はカタログ行の status と同期する（公開制御はカタログ）。
import { EVENT_CODE_PATTERN, findEvent, TENANT_SLUG_PATTERN } from '#shared/catalog'
import { FORM_HEADER, FRAME_IF_PREFIX, FRAME_IN_PREFIX, OPTIONS_HEADER, metaPairs, parseFormRows, parseMeta, parseOptionRows, validateDefinition, zipRows } from '#shared/schema'
import type { FormItem, OptionItem } from '#shared/schema'
import { metaTabRows } from '#shared/seed'
import { repeatHeader, submissionHeader } from '#shared/rows'
import { requireTenantMembership } from '../utils/auth'
import { readCatalog, updateCatalogRow } from '../utils/catalog'
import { invalidateFormCache, readForm } from '../utils/formRead'
import { selectStore } from '../utils/sheetStore'

export default defineEventHandler(async (event) => {
  const body = await readBody<{
    tenant?: string
    code?: string
    meta?: Record<string, string>
    items?: Record<string, unknown>[]
    options?: Record<string, unknown>[]
  }>(event)

  const tenant = String(body?.tenant ?? '')
  const code = String(body?.code ?? '')
  if (!TENANT_SLUG_PATTERN.test(tenant) || !EVENT_CODE_PATTERN.test(code)) {
    throw createError({ statusCode: 400, statusMessage: 'tenant/code が不正です' })
  }

  const membership = await requireTenantMembership(event, tenant)
  const store = await selectStore()
  const row = findEvent(await readCatalog(store), membership.slug, code)
  if (!row) throw createError({ statusCode: 404, statusMessage: 'フォームが見つかりません' })

  // 送られてきたオブジェクトをシート行経由で正規化（既定値・型を parse 側で確定させる）
  const itemRows = (body?.items ?? []).map((it) => [
    String(it.key ?? ''), String(it.label ?? ''), String(it.type ?? ''), String(it.required ?? ''), String(it.requiredIf ?? ''),
    String(it.visibleIf ?? ''), String(it.help ?? ''), String(it.placeholder ?? ''), String(it.group ?? ''), String(it.order ?? ''),
    String(it.span ?? ''), String(it.control ?? ''), String(it.min ?? ''), String(it.max ?? ''), String(it.pattern ?? ''),
    String(it.scope ?? 'submission'), String(it.column ?? ''), String(it.enabled ?? ''), String(it.frameMax ?? ''),
  ])
  const optionRows = (body?.options ?? []).map((o) => [
    String(o.itemKey ?? ''), String(o.order ?? ''), String(o.value ?? ''), String(o.label ?? ''), String(o.note ?? ''), String(o.default ?? ''),
  ])
  const items: FormItem[] = parseFormRows(zipRows(FORM_HEADER, [FORM_HEADER, ...itemRows]))
  const options: OptionItem[] = parseOptionRows(zipRows(OPTIONS_HEADER, [OPTIONS_HEADER, ...optionRows]))
  // 枠自体の表示条件は meta の `frame_if.<枠名>` 行として書く（body.frame_ifs = { 枠名: 'key=値1,値2' }）
  // 繰り返し枠の入れ子は meta の `frame_in.<繰り返し枠名>` 行（body.frame_parents = { 繰り返し枠名: 親の出し分け枠名 }）
  const metaPairsIn: Record<string, string> = { ...(body?.meta ?? {}) as Record<string, string> }
  for (const [frame, cond] of Object.entries((body?.frame_ifs ?? {}) as Record<string, string>)) {
    metaPairsIn[`${FRAME_IF_PREFIX}${frame}`] = cond
  }
  for (const [frame, parent] of Object.entries((body?.frame_parents ?? {}) as Record<string, string>)) {
    metaPairsIn[`${FRAME_IN_PREFIX}${frame}`] = parent
  }
  // reception_prefix（受付コードの先頭桁）はビルダーでは編集しない。保存 payload に含まれない場合
  // 現在の meta の値をそのまま引き継ぐ（ビルダー UI はこの key を送らないため、保存で消えないようにする）
  if (metaPairsIn.reception_prefix === undefined) {
    const cur = metaPairs((await store.batchGet(row.spreadsheet_id, ['meta']))['meta'] ?? [])
    if (cur.reception_prefix !== undefined && cur.reception_prefix !== '') metaPairsIn.reception_prefix = cur.reception_prefix
  }
  // ブランド（テナント名＋アイコン）はビルダーでは編集しない。保存のたびに現在のテナントからスナップショットし直す。
  // 公開回答ページのヘッダーに表示するため（RLS のため公開側から tenants を直接読めない）。membership は上で確認済み。
  metaPairsIn.brand_name = membership.brand_name
  metaPairsIn.brand_icon_url = membership.brand_icon_url
  const meta = parseMeta(metaPairsIn)

  const issues = validateDefinition(meta, items, options)
  if (issues.length) throw createError({ statusCode: 400, statusMessage: '設定が不正です', data: { issues } })

  await store.writeRows(row.spreadsheet_id, 'meta', metaTabRows(meta))
  await store.writeRows(row.spreadsheet_id, 'form', [[...FORM_HEADER], ...itemRows])
  await store.writeRows(row.spreadsheet_id, 'options', [[...OPTIONS_HEADER], ...optionRows])

  // 回答シートのヘッダーを項目列と同期（行データは1行目だけ書き換えて保持する）。
  // 列数が減る（項目の削除・改名による同名列集約）と updateRow はセル数を超えて触れないため、
  // 古いヘッダーが末尾に「幽霊列」として残る。現行行幅まで '' で埋めて消す。
  // （幽霊列の下の行データに古い値は残る。不要ならシート上で手動削除。）
  const prev = await store.batchGet(row.spreadsheet_id, ['submission', 'repeats'])
  const syncHeader = async (tab: string, header: string[]) => {
    const width = Math.max(prev[tab]?.[0]?.length ?? 0, header.length)
    await store.updateRow(row.spreadsheet_id, tab, 1, [...header, ...Array(width - header.length).fill('')])
  }
  await Promise.all([syncHeader('submission', submissionHeader(items)), syncHeader('repeats', repeatHeader(items))])

  // meta.status とカタログ status を同期。
  // 上の row は readCatalog（60s キャッシュ）の時点のスナップショットで、古くなることがある
  // （その間に訪問者のアクセスで自動クローズされ、カタログが 'closed' になっている等）。
  // 古いスナップショットと比較して「同じ」と判定すると同期をスキップしてしまい、
  // 実際のカタログは 'closed' のまま＝ビルダーで保存してもフォームが開かない。
  // updateCatalogRow は行位置を Sheets から直接読み直して決定し、冪等なので毎回同期する。
  await updateCatalogRow(store, membership.slug, code, meta.status, (event.context.user as { email?: string } | undefined)?.email ?? 'app')

  invalidateFormCache(row.spreadsheet_id)
  return { ok: true }
})
