// イベント複製: 既存フォームの帳簿から定義（meta/form/options）をコピーして新帳簿へ + カタログ行（draft）を追加。
// 毎年ほぼ同じ内容のイベント・テスト用フォームの量産を想定（「コピーした帳簿を指定して作成」は
// seeding で上書きされるため不可 — これが本エンドポイント。runbook §3 参照）。
// 新スプレッドシートも手動作成 + グループ共有が必要（作成と同じ理由: SA にストレージ容量がない・§10-16）。
// 新フォームは status=draft・deadline 空で始まる。title は指定可（省略なら元の名前）。回答データはコピーしない。
import { EVENT_CODE_PATTERN, findEvent, TENANT_SLUG_PATTERN } from '#shared/catalog'
import { EVENT_TABS } from '#shared/seed'
import type { CatalogRow } from '#shared/catalog'
import { requireTenantMembership } from '../utils/auth'
import { appendCatalogRow, readCatalog } from '../utils/catalog'
import { duplicateForm } from '../utils/duplicateForm'
import { extractSpreadsheetId, SPREADSHEET_ID_PATTERN } from '../utils/spreadsheet'
import { fixturesEnabled, selectStore } from '../utils/sheetStore'

export default defineEventHandler(async (event) => {
  const body = await readBody<{
    tenant?: string
    source_code?: string
    code?: string
    title?: string
    spreadsheet_id?: string
  }>(event)
  const tenant = String(body?.tenant ?? '')
  const sourceCode = String(body?.source_code ?? '')
  const code = String(body?.code ?? '')
  const title = String(body?.title ?? '').trim()

  if (!TENANT_SLUG_PATTERN.test(tenant)) throw createError({ statusCode: 400, statusMessage: 'tenant が不正です' })
  if (!EVENT_CODE_PATTERN.test(sourceCode)) throw createError({ statusCode: 400, statusMessage: 'source_code は小文字英数字+_（2-32文字）です' })
  if (!EVENT_CODE_PATTERN.test(code)) throw createError({ statusCode: 400, statusMessage: 'event_code は小文字英数字+_（2-32文字）です' })
  if (sourceCode === code) throw createError({ statusCode: 400, statusMessage: '同じ event_code には複製できません' })

  const membership = await requireTenantMembership(event, tenant)
  const store = await selectStore()

  let catalog: CatalogRow[]
  try {
    catalog = await readCatalog(store)
  } catch (e) {
    console.error('forms-duplicate.post: catalog read failed', e)
    throw createError({ statusCode: 502, statusMessage: `カタログ帳簿の読み取りに失敗しました: ${(e as Error).message}` })
  }
  const source = findEvent(catalog, membership.slug, sourceCode)
  if (!source) throw createError({ statusCode: 404, statusMessage: `元のフォームが見つかりません: ${sourceCode}` })
  if (findEvent(catalog, membership.slug, code)) {
    throw createError({ statusCode: 409, statusMessage: 'この event_code は既に使われています' })
  }

  const rawSheet = String(body?.spreadsheet_id ?? '').trim()
  let spreadsheetId: string
  if (fixturesEnabled()) {
    // dev: ID 省略時は自動作成の便利さを残す（本番と同じ ensureSpreadsheet 経路には通す）
    spreadsheetId = rawSheet ? extractSpreadsheetId(rawSheet) : await store.createSpreadsheet(`hinogakuforms-${membership.slug}-${code}`, EVENT_TABS)
    if (!SPREADSHEET_ID_PATTERN.test(spreadsheetId)) throw createError({ statusCode: 400, statusMessage: 'spreadsheet_id が不正です' })
  } else {
    if (!rawSheet) {
      throw createError({
        statusCode: 400,
        statusMessage:
          'spreadsheet_id は必須です。先に Google Spreadsheet を手動作成し、サービスアカウントが所属する Google グループに編集者として共有してから、その URL か ID を入力してください',
      })
    }
    const extracted = extractSpreadsheetId(rawSheet)
    if (!SPREADSHEET_ID_PATTERN.test(extracted)) throw createError({ statusCode: 400, statusMessage: 'spreadsheet_id が不正です（Spreadsheet の URL または ID を指定してください）' })
    spreadsheetId = extracted
  }
  // 元と同じシートへの複製は自分のタブを丸ごと上書きすることになる（writeRows は全置換）— 絶対に通さない
  if (spreadsheetId === source.spreadsheet_id) {
    throw createError({ statusCode: 400, statusMessage: '元フォームと同じスプレッドシートには複製できません。新しいシートを準備してください' })
  }

  // SA のアクセス確認 + 不足タブの追加（未共有ならここで明確に落ちる）→ 定義コピー
  let duplicatedTitle = source.title
  try {
    await store.ensureSpreadsheet(spreadsheetId, EVENT_TABS)
    const dup = await duplicateForm(store, source.spreadsheet_id, spreadsheetId, title || undefined)
    duplicatedTitle = dup.meta.title
  } catch (e) {
    console.error('forms-duplicate.post: sheet step failed', source.spreadsheet_id, spreadsheetId, e)
    throw createError({ statusCode: 502, statusMessage: `シート操作に失敗しました: ${(e as Error).message}` })
  }

  const now = new Date().toISOString()
  const row: CatalogRow = {
    tenant_slug: membership.slug,
    event_code: code,
    title: duplicatedTitle,
    status: 'draft',
    spreadsheet_id: spreadsheetId,
    created_at: now,
    updated_at: now,
    updated_by: (event.context.user as { email?: string } | undefined)?.email ?? 'app',
  }
  try {
    await appendCatalogRow(store, row)
  } catch (e) {
    console.error('forms-duplicate.post: catalog append failed', e)
    throw createError({ statusCode: 502, statusMessage: `カタログ帳簿への追記に失敗しました: ${(e as Error).message}` })
  }

  return {
    ok: true,
    code,
    source_code: sourceCode,
    url: `/t/${membership.slug}/f/${code}`,
    sheet_url: spreadsheetId.startsWith('fixture-') ? null : `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`,
  }
})