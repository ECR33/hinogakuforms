// カタログ帳簿（1つ、固定 ID）。design.md §2: events タブの行契約。
export const CATALOG_HEADER = ['tenant_slug', 'event_code', 'title', 'status', 'spreadsheet_id', 'created_at', 'updated_at', 'updated_by']

export type CatalogStatus = 'draft' | 'open' | 'closed'

export interface CatalogRow {
  tenant_slug: string
  event_code: string
  title: string
  status: CatalogStatus
  spreadsheet_id: string
  created_at: string
  updated_at: string
  updated_by: string
}

/** event_code はテナント内一意（tenant_slug+code がキー）。小文字英数字と _ */
export const EVENT_CODE_PATTERN = /^[a-z][a-z0-9_]{1,31}$/

/** slack2mail の tenants.slug と同じ書式 */
export const TENANT_SLUG_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/

export function parseCatalogRows(rows: unknown[][]): CatalogRow[] {
  const out: CatalogRow[] = []
  for (const r of rows.slice(1)) {
    const cell = (i: number) => (typeof r[i] === 'string' ? String(r[i]).trim() : '')
    const tenant = cell(0)
    const code = cell(1)
    const sheet = cell(4)
    if (!tenant || !code || !sheet) continue // 不完全行はスキップ（人が消した行など）
    const st = cell(3)
    out.push({
      tenant_slug: tenant,
      event_code: code,
      title: cell(2),
      status: st === 'open' || st === 'closed' ? st : 'draft',
      spreadsheet_id: sheet,
      created_at: cell(5),
      updated_at: cell(6),
      updated_by: cell(7),
    })
  }
  return out
}

export function catalogRowCells(row: CatalogRow): string[] {
  return [row.tenant_slug, row.event_code, row.title, row.status, row.spreadsheet_id, row.created_at, row.updated_at, row.updated_by]
}

export function findEvent(rows: CatalogRow[], tenant: string, code: string): CatalogRow | null {
  return rows.find((r) => r.tenant_slug === tenant && r.event_code === code) ?? null
}

export function eventsForTenant(rows: CatalogRow[], tenant: string): CatalogRow[] {
  return rows.filter((r) => r.tenant_slug === tenant)
}

/** 公開記入画面の URL */
export function eventUrl(tenantSlug: string, code: string): string {
  return `/t/${tenantSlug}/f/${code}`
}

/**
 * 推測しにくいランダムな event_code を生成する（回答リンクを「知人だけ」に配布したい場合用）。
 * alphabet: 判別しやすい小文字・数字のみ（l は 1 と混同するため除外）。12文字 ≒ 33^12 ≒ 10^18 通りで
 * 総当たりは実質不可。先頭は必ず英文字（EVENT_CODE_PATTERN の制約）。
 * crypto.getRandomValues が無い環境（テスト等）は Math.random にフォールバックする。
 */
const RANDOM_CODE_LETTERS = 'abcdefghijkmnopqrstuvwxyz' // l 除く 25種
const RANDOM_CODE_ALPHABET = RANDOM_CODE_LETTERS + '23456789' // 33種（0/1 の混同を避ける）
const RANDOM_CODE_LEN = 12

export function randomEventCode(): string {
  const pick = (s: string): string => {
    if (typeof crypto !== 'undefined' && typeof crypto?.getRandomValues === 'function') {
      const buf = new Uint32Array(1)
      crypto.getRandomValues(buf)
      return s[buf[0] % s.length]
    }
    return s[Math.floor(Math.random() * s.length)]
  }
  let code = pick(RANDOM_CODE_LETTERS)
  for (let i = 0; i < RANDOM_CODE_LEN - 1; i++) code += pick(RANDOM_CODE_ALPHABET)
  return code
}
