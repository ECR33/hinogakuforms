import type { CatalogRow, CatalogStatus } from '#shared/catalog'
import { CATALOG_HEADER, catalogRowCells, parseCatalogRows } from '#shared/catalog'
import type { SheetStore } from './sheetStore'
import { catalogSpreadsheetId } from './sheetStore'

const CACHE_TTL_MS = 60_000
let cache: { rows: CatalogRow[]; at: number } | null = null

export function invalidateCatalogCache(): void {
  cache = null
}

/** events タブを読む（TTL キャッシュ 60s。人は Sheets から直接編集するので短 TTL）。
 *  bypassCache=true はキャッシュを無視して読み直す（公開判定など「開いたか」を確認する箇所用）。
 *  なおキャッシュは無効化は isolates ローカルなので、他 isolate の古いエントリは TTL まで残る点に注意。 */
export async function readCatalog(store: SheetStore, bypassCache = false): Promise<CatalogRow[]> {
  if (!bypassCache && cache && Date.now() - cache.at < CACHE_TTL_MS) return cache.rows
  const rows = parseCatalogRows(await store.readTab(catalogSpreadsheetId(), 'events'))
  cache = { rows, at: Date.now() }
  return rows
}

export async function appendCatalogRow(store: SheetStore, row: CatalogRow): Promise<void> {
  await store.appendRow(catalogSpreadsheetId(), 'events', catalogRowCells(row))
  invalidateCatalogCache()
}

/** カタログ行の status/updated を更新（公開・閉じ）。行位置は tabs を直接読んで確定する */
export async function updateCatalogRow(store: SheetStore, tenant: string, code: string, status: CatalogStatus, updatedBy: string): Promise<void> {
  const raw = await store.readTab(catalogSpreadsheetId(), 'events')
  const idx = raw.findIndex((r) => r[0] === tenant && r[1] === code)
  if (idx < 0) throw new Error(`カタログ行がありません: ${tenant}/${code}`)
  const cells = [...raw[idx]]
  cells[3] = status
  cells[6] = new Date().toISOString()
  cells[7] = updatedBy
  await store.updateRow(catalogSpreadsheetId(), 'events', idx + 1, cells)
  invalidateCatalogCache()
}

/**
 * ソフト削除: カタログ行だけを消す。帳簿スプレッドシート（meta/form/options/submission/repeats）は
 * Drive に残る = 回答データ・QR 受付の元は消えない。code は再利用可能になる（findEvent が消える）。
 * 復元は Sheets で行を書き戻す（spreadsheet_id を覚えているなら元帳簿に再接続できる）。
 * events タブを再書き込み（行が減る残行は store 側が空セルで潰す）。
 */
export async function removeCatalogRow(store: SheetStore, tenant: string, code: string): Promise<CatalogRow | null> {
  const raw = await store.readTab(catalogSpreadsheetId(), 'events')
  const idx = raw.findIndex((r) => String(r[0]).trim() === tenant && String(r[1]).trim() === code)
  if (idx < 0) return null
  await store.writeRows(catalogSpreadsheetId(), 'events', raw.filter((_, i) => i !== idx))
  invalidateCatalogCache()
  return parseCatalogRows([CATALOG_HEADER, raw[idx]])[0] ?? null
}

/**
 * event_code の変更（code のローテーション）。spreadsheet_id などはそのままなので
 * 帳簿スプレッドシート（回答データ・受付コードの元）はそのまま使える。
 * 変更後、旧 code は findEvent にヒットせず公開画面は 404 になる（＝旧リンクは書き込めない）。
 * 受付コードの先頭桁は meta.reception_prefix に固定済みなので、既存申込の訂正照合は影響を受けない。
 */
export async function renameCatalogRow(store: SheetStore, tenant: string, code: string, newCode: string, updatedBy: string): Promise<CatalogRow | null> {
  const raw = await store.readTab(catalogSpreadsheetId(), 'events')
  const idx = raw.findIndex((r) => String(r[0]).trim() === tenant && String(r[1]).trim() === code)
  if (idx < 0) return null
  const cells = [...raw[idx]]
  cells[1] = newCode
  cells[6] = new Date().toISOString()
  cells[7] = updatedBy
  await store.updateRow(catalogSpreadsheetId(), 'events', idx + 1, cells)
  invalidateCatalogCache()
  return parseCatalogRows([CATALOG_HEADER, cells])[0] ?? null
}
