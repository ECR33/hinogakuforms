/**
 * Google Sheets を Workers 上で読む/書く最小クライアント（hinotike の server/utils/googleSheets.ts と同じ方式）。
 * googleapis は使わない: サービスアカウント鍵から JWT(RS256) 自前署名 → oauth2 jwt-bearer grant → REST v4。
 * 署名は Web Crypto を優先、node:crypto にフォールバック（dev の Node と workerd で使える側が異なる）。
 */

const OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token'
const SHEETS_SCOPE = 'https://www.googleapis.com/auth/spreadsheets'
const DRIVE_FILE_SCOPE = 'https://www.googleapis.com/auth/drive.file'
const SHEETS_API = 'https://sheets.googleapis.com/v4/spreadsheets'
const DRIVE_API = 'https://www.googleapis.com/drive/v3'

export interface ServiceAccountKey {
  client_email: string
  private_key: string
}

export function envCandidates(name: string): string[] {
  const out: string[] = []
  for (const v of [
    (globalThis as { __env__?: Record<string, string> }).__env__?.[name],
    (globalThis as { process?: { env?: Record<string, string> } }).process?.env?.[name],
  ]) {
    if (typeof v === 'string' && v.length > 0 && !out.includes(v)) out.push(v)
  }
  return out
}

/** PEM の改行が "\\n" の2文字で渡される環境（text var / CI）を実改行に戻す */
export function normalizePrivateKey(pem: string): string {
  const cr = pem.replace(/\r/g, '')
  if (!cr.includes('\n') && cr.includes('\\n')) return cr.replace(/\\n/g, '\n')
  return cr
}

export function parseServiceAccountJson(raw: string): ServiceAccountKey | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  const obj = parsed as Partial<ServiceAccountKey>
  if (!obj || typeof obj.client_email !== 'string' || !obj.client_email.includes('@')) return null
  if (typeof obj.private_key !== 'string' || !obj.private_key.includes('PRIVATE KEY')) return null
  return { client_email: obj.client_email, private_key: normalizePrivateKey(obj.private_key) }
}

async function readKeyFile(pathSpec: string): Promise<ServiceAccountKey | null> {
  try {
    const { readFile } = await import('node:fs/promises')
    const { resolve } = await import('node:path')
    const raw = await readFile(resolve(process.cwd(), pathSpec), 'utf8')
    return parseServiceAccountJson(raw)
  } catch {
    return null
  }
}

/** 鍵解決: GOOGLE_SERVICE_ACCOUNT_JSON(文字列) → GOOGLE_SERVICE_ACCOUNT_JSON_PATH(ファイル)。dev の process.env にパスが載る形にも対応 */
export async function readServiceAccountKey(): Promise<ServiceAccountKey | null> {
  for (const raw of envCandidates('GOOGLE_SERVICE_ACCOUNT_JSON')) {
    const key = parseServiceAccountJson(raw)
    if (key) return key
  }
  const pathCandidates = [
    ...envCandidates('GOOGLE_SERVICE_ACCOUNT_JSON_PATH'),
    ...envCandidates('GOOGLE_SERVICE_ACCOUNT_JSON').filter((v) => !v.trim().startsWith('{')),
  ]
  for (const p of pathCandidates) {
    const key = await readKeyFile(p)
    if (key) return key
  }
  return null
}

export function base64Url(bytes: Uint8Array): string {
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function base64UrlText(text: string): string {
  return base64Url(new TextEncoder().encode(text))
}

export function pemToDer(pem: string): Uint8Array {
  const body = pem.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '')
  const bin = atob(body)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return bytes
}

export async function signRs256(data: string, pem: string): Promise<string> {
  const subtle = globalThis.crypto?.subtle
  if (subtle) {
    try {
      const der = pemToDer(pem)
      const key = await subtle.importKey(
        'pkcs8',
        der as unknown as BufferSource,
        { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256', namedCurve: 'P-256' },
        false,
        ['sign'],
      )
      const sig = await subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(data))
      return base64Url(new Uint8Array(sig))
    } catch {
      // workerd の pkcs8 import が失敗する環境では node:crypto 側へ
    }
  }
  const { createSign } = await import('node:crypto')
  const signer = createSign('sha256')
  signer.update(data)
  signer.end()
  return base64Url(new Uint8Array(signer.sign(pem)))
}

export async function signedJwt(sa: ServiceAccountKey, scope: string, nowMs = Date.now()): Promise<string> {
  const iat = Math.floor(nowMs / 1000)
  const header = base64UrlText(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))
  const payload = base64UrlText(JSON.stringify({ iss: sa.client_email, scope, aud: OAUTH_TOKEN_URL, exp: iat + 3600, iat }))
  const signature = await signRs256(`${header}.${payload}`, sa.private_key)
  return `${header}.${payload}.${signature}`
}

export async function sheetsAccessToken(sa: ServiceAccountKey, scope = SHEETS_SCOPE): Promise<string> {
  const assertion = await signedJwt(sa, scope)
  const res = await fetch(OAUTH_TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
  })
  const json = (await res.json().catch(() => null)) as { access_token?: string; error?: string; error_description?: string } | null
  if (!res.ok || !json?.access_token) {
    throw new Error(`Google token 取得失敗 (${res.status}): ${json?.error ?? 'unknown'}${json?.error_description ? ` — ${json.error_description}` : ''}`)
  }
  return json.access_token
}

function cellStr(v: unknown): string {
  if (typeof v === 'string') return v.trim()
  if (v === undefined || v === null) return ''
  return String(v)
}

/** ワークシート全部の行（1行目=ヘッダー）。sheet は URL encode（タイトルに Spaces を含む） */
export async function readTab(id: string, tab: string, token: string): Promise<string[][]> {
  const res = await fetch(`${SHEETS_API}/${encodeURIComponent(id)}/values/${encodeURIComponent(tab)}`, {
    headers: { authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(8000),
  })
  if (!res.ok) {
    const body = await res.text().catch(() => '')
    throw new Error(`シート値の取得失敗 (${res.status}): ${body.slice(0, 200)}`)
  }
  const json = (await res.json()) as { values?: unknown[][] }
  return (json.values ?? []).map((r) => r.map(cellStr))
}

/** 複数タブを1往復で読む（設定読み: meta+form+options）。
 *  batchGet は GET。ranges はクエリパラメータ（繰り返し可）。
 *  POST にすると「ページが見つかりません」HTML の 400 が返る。応答のキーは valueRanges */
export async function batchGet(id: string, tabs: string[], token: string): Promise<Record<string, string[][]>> {
  const qs = new URLSearchParams()
  for (const t of tabs) qs.append('ranges', t)
  const res = await fetch(`${SHEETS_API}/${encodeURIComponent(id)}/values:batchGet?${qs.toString()}`, {
    headers: { authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(8000),
  })
  if (!res.ok) {
    const body = await res.text().catch(() => '')
    throw new Error(`batchGet 失敗 (${res.status}): ${body.slice(0, 200)}`)
  }
  const json = (await res.json()) as { valueRanges?: { values?: unknown[][] }[] }
  const out: Record<string, string[][]> = {}
  json.valueRanges?.forEach((r, i) => {
    out[tabs[i]] = (r.values ?? []).map((row) => row.map(cellStr))
  })
  return out
}

/** 追記行を行の列表末尾から探して行番号（1 起点）を返す。見つからなければ null。
 *  append 応答に updatedRange が無い時の採番フォールバック用 */
export function findAppendedRow(rows: string[][], cells: string[]): number | null {
  const norm = (row: string[]) => row.map((c) => String(c).trim())
  const target = norm(cells)
  while (target.length > 0 && target[target.length - 1] === '') target.pop() // 末尾の空セルは読取り側が返さないことがある
  if (target.length === 0) return null
  for (let i = rows.length - 1; i >= 0; i--) {
    const row = norm(rows[i])
    if (row.length >= target.length && target.every((c, j) => row[j] === c)) return i + 1
  }
  return null
}

/** 末尾に行を追加。追加された行番号（1 起点）を返す（採番の根） */
export async function appendRow(id: string, tab: string, cells: string[], scopeToken: Promise<string>): Promise<{ startRow: number }> {
  const token = await scopeToken
  const res = await fetch(
    `${SHEETS_API}/${encodeURIComponent(id)}/values/${encodeURIComponent(`${tab}!A1`)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
    {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ values: [cells] }),
      signal: AbortSignal.timeout(8000),
    },
  )
  if (!res.ok) {
    const body = await res.text().catch(() => '')
    throw new Error(`append 失敗 (${res.status}): ${body.slice(0, 200)}`)
  }
  // values.append の応答 updatedRange は A1 表記の文字列（例: "events!A12:I12"）。
  // startRow を持つオブジェクトではない。行番号は文字列から抜く
  const raw = await res.text()
  let json: { updatedRange?: string | { startRow?: number } } = {}
  try {
    json = JSON.parse(raw) as typeof json
  } catch {
    /* 非 JSON 応答は空として扱い、下のフォールバックに任せる */
  }
  const ur = json.updatedRange
  if (ur && typeof ur === 'object' && typeof ur.startRow === 'number') return { startRow: ur.startRow }
  if (typeof ur === 'string') {
    const tail = ur.includes('!') ? ur.split('!').pop()! : ur
    const m = /^([A-Z]+)(\d+)/.exec(tail)
    if (m) return { startRow: Number(m[2]) }
  }
  // updatedRange が無い（または読めない）200 応答。追記自体は成功していることが多いため、
  // タブを読み直して追記行の位置を確定する（採番のフォールバック）
  const rows = await readTab(id, tab, token)
  const startRow = findAppendedRow(rows, cells)
  if (startRow === null) {
    throw new Error(`append 応答に updatedRange が無く、追記行も見つからない (${res.status}): ${raw.slice(0, 200)}`)
  }
  console.warn(`appendRow: updatedRange 不在のため読取りで追記行を確定 (${res.status}) tab=${tab} startRow=${startRow} raw=${raw.slice(0, 200)}`)
  return { startRow }
}

/** 特定行の更新（再提出: 同じ番号行を書き換える）。行番号は 1 起点 */
export async function updateRow(id: string, tab: string, rowNumber: number, cells: string[], scopeToken: Promise<string>): Promise<void> {
  const token = await scopeToken
  const res = await fetch(
    `${SHEETS_API}/${encodeURIComponent(id)}/values/${encodeURIComponent(`${tab}!A${rowNumber}`)}?valueInputOption=RAW`,
    {
      method: 'PUT',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ values: [cells] }),
      signal: AbortSignal.timeout(8000),
    },
  )
  if (!res.ok) {
    const body = await res.text().catch(() => '')
    throw new Error(`行更新失敗 (${res.status}): ${body.slice(0, 200)}`)
  }
}

/** タブ全体を A1 から書き直す（設定保存・seed・カタログ行削除用）。行が減る場合は残行を空セルで潰す（残行が後から読めて ghost になるのを防ぐ） */
export async function writeRows(id: string, tab: string, rows: string[][], scopeToken: Promise<string>): Promise<void> {
  const token = await scopeToken
  let existing: string[][] = []
  try { existing = await readTab(id, tab, token) } catch { /* 空タブ・読み取り失敗なら追加なし */ }
  const width = Math.max(existing.reduce((m, r) => Math.max(m, r.length), 0), 1)
  const values = rows.map((r) => [...r])
  while (values.length < existing.length) values.push(Array.from({ length: width }, () => ''))
  const res = await fetch(
    // valueInputOption は URL クエリパラメータで必須（欠くと 400 'valueInputOption' is required）
    `${SHEETS_API}/${encodeURIComponent(id)}/values/${encodeURIComponent(`${tab}!A1`)}?valueInputOption=RAW`,
    {
      method: 'PUT',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ values }),
      signal: AbortSignal.timeout(8000),
    },
  )
  if (!res.ok) {
    const body = await res.text().catch(() => '')
    throw new Error(`シート書き込み失敗 (${res.status}): ${body.slice(0, 200)}`)
  }
}

/** 既存スプレッドシートのメタ情報（タブ一覧）を取る。SA が編集者共有されたシートかどうかもここで分かる */
export async function getSpreadsheetMeta(id: string, token: string): Promise<{ title: string; tabs: string[] }> {
  const res = await fetch(`${SHEETS_API}/${encodeURIComponent(id)}`, {
    headers: { authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(8000),
  })
  if (!res.ok) {
    const body = await res.text().catch(() => '')
    throw new Error(`スプレッドシート情報の取得失敗 (${res.status}): ${body.slice(0, 200)}`)
  }
  const json = (await res.json()) as { properties?: { title?: string }; sheets?: { properties?: { title?: string } }[] }
  return {
    title: json.properties?.title ?? '',
    tabs: (json.sheets ?? []).map((s) => s.properties?.title ?? '').filter((t) => t.length > 0),
  }
}

/**
 * 手動作成したスプレッドシートに不足タブを追加する（batchUpdate addSheet）。
 * ファイルの「作成」ではないので SA のストレージ容量制限の影響を受けない。
 * 既に同名タブがあればスキップ（冪等）。
 */
export async function ensureSheets(id: string, tabTitles: string[], token: string): Promise<void> {
  // 既存タブを見て、無いものだけ追加する（同名タブの addSheet は 400 になるため）。
  // getSpreadsheetMeta の失敗（共有されていない等）はそのまま投げる → API 側で案内に使える
  const meta = await getSpreadsheetMeta(id, token)
  const missing = tabTitles.filter((t) => !meta.tabs.includes(t))
  if (missing.length === 0) return
  const res = await fetch(`${SHEETS_API}/${encodeURIComponent(id)}:batchUpdate`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      requests: missing.map((title) => ({ addSheet: { properties: { title } } })),
    }),
    signal: AbortSignal.timeout(10000),
  })
  if (!res.ok) {
    const body = await res.text().catch(() => '')
    throw new Error(`タブ追加失敗 (${res.status}): ${body.slice(0, 200)}`)
  }
}

/** 新しいスプレッドシートを既定タブ付きで作成（**dev/fixture 向け**。本番の SA にはストレージ容量がなく 403 になる。§10-16: 本番は手動作成 + ensureSheets 方式） */
export async function createSpreadsheet(name: string, tabTitles: string[], sa: ServiceAccountKey): Promise<string> {
  // 作成は Sheets API の spreadsheets.create なので Sheets スコープのトークンが要る（drive.file だと 403）
  const token = await sheetsAccessToken(sa, SHEETS_SCOPE)
  const res = await fetch(`${SHEETS_API}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ properties: { title: name }, sheets: tabTitles.map((t) => ({ properties: { title: t } })) }),
    signal: AbortSignal.timeout(10000),
  })
  if (!res.ok) {
    const body = await res.text().catch(() => '')
    throw new Error(`スプレッドシート作成失敗 (${res.status}): ${body.slice(0, 200)}`)
  }
  const json = (await res.json()) as { spreadsheetId?: string }
  if (!json.spreadsheetId) throw new Error('作成応答に spreadsheetId が無い')
  // 「リンクを知った人 = 編集者」にして運営が Sheets から直接編集できるようにする（dev 既定。本番共有は §10）
  // 共有（permissions）は Drive API なので Drive スコープのトークンを別取りする（この関数が作ったファイルは drive.file で可）
  const shareToken = await sheetsAccessToken(sa, DRIVE_FILE_SCOPE)
  const share = await fetch(`${DRIVE_API}/files/${encodeURIComponent(json.spreadsheetId)}/permissions`, {
    method: 'POST',
    headers: { authorization: `Bearer ${shareToken}`, 'content-type': 'application/json' },
    body: JSON.stringify({ type: 'anyone', role: 'editor', allowFileDiscovery: false }),
    signal: AbortSignal.timeout(8000),
  })
  if (!share.ok) {
    const body = await share.text().catch(() => '')
    throw new Error(`共有設定失敗 (${share.status}): ${body.slice(0, 200)}`)
  }
  return json.spreadsheetId
}
