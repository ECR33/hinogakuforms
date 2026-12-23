// イベント作成: 作成者が**手動で作った**帳簿スプレッドシート + 不足タブ + 初期行 + カタログ行（draft）。テナント会員のみ
// SA にはストレージ容量がなくスプレッドシートを自動作成できない（Workspace 無料プラン・§10-16）ため、
// 「人間がシートを作製 → SA が所属する Google グループに編集者共有 → URL/ID を貼る」方式にした。
// 不足タブ（meta/form/options/submission/repeats）と初期行の seeding はシステム側が行う。
import { EVENT_CODE_PATTERN, findEvent, TENANT_SLUG_PATTERN } from '#shared/catalog'
import { EVENT_TABS, seedTabRows } from '#shared/seed'
import type { CatalogRow } from '#shared/catalog'
import { receptionPrefix } from '#shared/reception'
import { requireTenantMembership } from '../utils/auth'
import { appendCatalogRow, readCatalog } from '../utils/catalog'
import { extractSpreadsheetId, SPREADSHEET_ID_PATTERN } from '../utils/spreadsheet'
import { fixturesEnabled, selectStore } from '../utils/sheetStore'

export default defineEventHandler(async (event) => {
  const body = await readBody<{ tenant?: string; code?: string; title?: string; spreadsheet_id?: string }>(event)
  const tenant = String(body?.tenant ?? '')
  const code = String(body?.code ?? '')
  const title = String(body?.title ?? '').trim()

  if (!TENANT_SLUG_PATTERN.test(tenant)) throw createError({ statusCode: 400, statusMessage: 'tenant が不正です' })
  if (!EVENT_CODE_PATTERN.test(code)) throw createError({ statusCode: 400, statusMessage: 'event_code は小文字英数字+_（2-32文字）です' })
  if (!title) throw createError({ statusCode: 400, statusMessage: 'title は必須です' })

  const membership = await requireTenantMembership(event, tenant)
  const store = await selectStore()

  let catalog: CatalogRow[]
  try {
    catalog = await readCatalog(store)
  } catch (e) {
    console.error('forms.post: catalog read failed', e)
    throw createError({ statusCode: 502, statusMessage: `カタログ帳簿の読み取りに失敗しました: ${(e as Error).message}` })
  }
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

  // SA のアクセス確認 + 不足タブの追加（未共有ならここで明確に落ちる。タブの作成はファイル作成ではなく容量制限の影響を受けない）
  // Google API の失敗は素の Error のままだと汎用 500 になるため、理由が見える 502 に変換してログも残す
  try {
    await store.ensureSpreadsheet(spreadsheetId, EVENT_TABS)
    // 受付コードの先頭桁はここで固定して seed する（code 変更機能でも受付コードを安定させるため。shared/reception.ts）
    // ブランド（テナント名＋アイコン）もここでスナップショットする（公開回答ページのヘッダー表示用。RLS のため公開側から tenants を直接読めない）
    const rows = seedTabRows(title, receptionPrefix(membership.slug, code), { name: membership.brand_name, iconUrl: membership.brand_icon_url })
    for (const tab of EVENT_TABS) await store.writeRows(spreadsheetId, tab, rows[tab])
  } catch (e) {
    console.error('forms.post: sheet step failed', spreadsheetId, e)
    throw createError({ statusCode: 502, statusMessage: `シート操作に失敗しました: ${(e as Error).message}` })
  }

  const now = new Date().toISOString()
  const row: CatalogRow = {
    tenant_slug: membership.slug,
    event_code: code,
    title,
    status: 'draft',
    spreadsheet_id: spreadsheetId,
    created_at: now,
    updated_at: now,
    updated_by: (event.context.user as { email?: string } | undefined)?.email ?? 'app',
  }
  try {
    await appendCatalogRow(store, row)
  } catch (e) {
    console.error('forms.post: catalog append failed', e)
    throw createError({ statusCode: 502, statusMessage: `カタログ帳簿への追記に失敗しました: ${(e as Error).message}` })
  }

  return {
    ok: true,
    code,
    spreadsheet_id: spreadsheetId,
    url: `/t/${membership.slug}/f/${code}`,
    sheet_url: spreadsheetId.startsWith('fixture-') ? null : `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`,
  }
})