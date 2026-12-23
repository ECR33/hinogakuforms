/**
 * シートストア選択: FIXTURES=1 → FixtureStore（ローカル JSON。dev は実 Google/実 Supabase を叩かない）、
 * それ以外 → GoogleStore（サービスアカウント + REST）。同一インターフェース。
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import * as client from './sheetsClient'
import type { ServiceAccountKey } from './sheetsClient'

export interface SheetStore {
  readTab(id: string, tab: string): Promise<string[][]>
  batchGet(id: string, tabs: string[]): Promise<Record<string, string[][]>>
  appendRow(id: string, tab: string, cells: string[]): Promise<{ startRow: number }>
  updateRow(id: string, tab: string, rowNumber: number, cells: string[]): Promise<void>
  writeRows(id: string, tab: string, rows: string[][]): Promise<void>
  createSpreadsheet(name: string, tabTitles: string[]): Promise<string>
  /** 手動作成したシートに不足タブだけ追加する（SA はファイル作成不可だが、既存シートへのタブ追加は可能） */
  ensureSpreadsheet(id: string, tabTitles: string[]): Promise<void>
}

export function fixturesEnabled(): boolean {
  return process.env.FIXTURES === '1'
}

// ---------- GoogleStore ----------

async function editToken(sa: ServiceAccountKey): Promise<string> {
  return client.sheetsAccessToken(sa)
}

export function googleStore(sa: ServiceAccountKey): SheetStore {
  return {
    async readTab(id, tab) {
      return client.readTab(id, tab, await client.sheetsAccessToken(sa))
    },
    async batchGet(id, tabs) {
      return client.batchGet(id, tabs, await client.sheetsAccessToken(sa))
    },
    appendRow(id, tab, cells) {
      return client.appendRow(id, tab, cells, editToken(sa))
    },
    updateRow(id, tab, rowNumber, cells) {
      return client.updateRow(id, tab, rowNumber, cells, editToken(sa))
    },
    writeRows(id, tab, rows) {
      return client.writeRows(id, tab, rows, editToken(sa))
    },
    createSpreadsheet(name, tabTitles) {
      return client.createSpreadsheet(name, tabTitles, sa)
    },
    async ensureSpreadsheet(id, tabTitles) {
      await client.ensureSheets(id, tabTitles, await client.sheetsAccessToken(sa))
    },
  }
}

// ---------- FixtureStore ----------
// 単一 JSON ファイルに全帳簿を置く。dev の検証用（実 Sheets に触れない）。

export interface FixtureData {
  catalog_id: string
  spreadsheets: Record<string, { name: string; tabs: Record<string, string[][]> }>
}

export function fixturePath(): string {
  return resolve(process.env.FIXTURE_DIR ?? '/tmp/hinogakuforms-fixtures.json')
}

async function load(): Promise<FixtureData> {
  try {
    return JSON.parse(await readFile(fixturePath(), 'utf8')) as FixtureData
  } catch {
    return { catalog_id: 'fixture-catalog', spreadsheets: {} }
  }
}

async function save(data: FixtureData): Promise<void> {
  const p = fixturePath()
  await mkdir(dirname(p), { recursive: true })
  await writeFile(p, JSON.stringify(data, null, 2), 'utf8')
}

function ensureSheet(data: FixtureData, id: string): { name: string; tabs: Record<string, string[][]> } {
  const sheet = data.spreadsheets[id]
  if (!sheet) throw new Error(`fixture シート ${id} がありません`)
  return sheet
}

export function fixtureStore(): SheetStore {
  return {
    async readTab(id, tab) {
      return ensureSheet(await load(), id).tabs[tab] ?? []
    },
    async batchGet(id, tabs) {
      const sheet = ensureSheet(await load(), id)
      const out: Record<string, string[][]> = {}
      for (const t of tabs) out[t] = sheet.tabs[t] ?? []
      return out
    },
    async appendRow(id, tab, cells) {
      const data = await load()
      const sheet = ensureSheet(data, id)
      const rows = sheet.tabs[tab] ?? []
      rows.push(cells)
      sheet.tabs[tab] = rows
      await save(data)
      return { startRow: rows.length } // 1 起点（ヘッダー行込みの行番号）
    },
    async updateRow(id, tab, rowNumber, cells) {
      const data = await load()
      const sheet = ensureSheet(data, id)
      const rows = sheet.tabs[tab] ?? []
      rows[rowNumber - 1] = cells
      sheet.tabs[tab] = rows
      await save(data)
    },
    async writeRows(id, tab, rows) {
      const data = await load()
      ensureSheet(data, id).tabs[tab] = rows
      await save(data)
    },
    async createSpreadsheet(name, tabTitles) {
      const data = await load()
      const id = `fixture-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
      const tabs: Record<string, string[][]> = {}
      for (const t of tabTitles) tabs[t] = []
      data.spreadsheets[id] = { name, tabs }
      await save(data)
      return id
    },
    async ensureSpreadsheet(id, tabTitles) {
      // 無ければそのまま作り、あれば不足タブだけ追加（本番の「手動作成→ID 登録」と同じ経路を dev でも通す）
      const data = await load()
      const sheet = data.spreadsheets[id]
      const tabs = sheet?.tabs ?? {}
      let changed = false
      for (const t of tabTitles) if (!(t in tabs)) { tabs[t] = []; changed = true }
      if (!sheet || changed) {
        data.spreadsheets[id] = { name: sheet?.name ?? id, tabs }
        await save(data)
      }
    },
  }
}

/** 現在選択されているストア（FIXTURES で切替）。Google 鍵が無いなら明示エラー */
export async function selectStore(): Promise<SheetStore> {
  if (fixturesEnabled()) return fixtureStore()
  const sa = await client.readServiceAccountKey()
  if (!sa) throw new Error('サービスアカウント鍵がありません (GOOGLE_SERVICE_ACCOUNT_JSON / _PATH)')
  return googleStore(sa)
}

/** カタログ帳簿の ID。dev fixture は 'fixture-catalog'、本番は text var CATALOG_SPREADSHEET_ID */
export function catalogSpreadsheetId(): string {
  if (fixturesEnabled()) return 'fixture-catalog'
  return envCatalogId()
}

function envCatalogId(): string {
  const v = (globalThis as { __env__?: Record<string, string> }).__env__?.CATALOG_SPREADSHEET_ID
    ?? process.env.CATALOG_SPREADSHEET_ID
  if (!v) throw new Error('CATALOG_SPREADSHEET_ID が設定されていません')
  return v
}

/** dev fixture の初期化（カタログ + devpt の demo フォーム）。既にあれば何もしない */
export async function initFixtures(seedRows: (title: string) => Record<string, string[][]>): Promise<void> {
  if (!fixturesEnabled()) return
  const data = await load()
  if (!data.spreadsheets['fixture-catalog']) {
    data.spreadsheets['fixture-catalog'] = { name: 'hinogakuforms catalog (fixture)', tabs: { events: [] } }
  }
  if (!data.spreadsheets['fixture-devpt-demo']) {
    data.spreadsheets['fixture-devpt-demo'] = { name: 'devpt-demo', tabs: seedRows('dev demo フォーム') }
    data.spreadsheets['fixture-catalog'].tabs.events = [
      ['tenant_slug', 'event_code', 'title', 'status', 'spreadsheet_id', 'created_at', 'updated_at', 'updated_by'],
      ['devpt', 'demo', 'dev demo フォーム', 'open', 'fixture-devpt-demo', new Date().toISOString(), new Date().toISOString(), 'fixture'],
    ]
  }
  await save(data)
}
