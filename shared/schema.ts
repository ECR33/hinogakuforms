// スキーマ契約: シート行 ⇄ 定義オブジェクトの正。
// design.md §2 の `meta` / `form` / `options` タブ。Supabase・DBテーブル持たない。
// 条件の形式:
//   - `visible_if` 列を `form` タブに追加（表示分岐。必須分岐は `required_if`）
//   - 繰り返し枠項目(scope=repeat)の条件は本体(submission)の値を評価する

export const FORM_TYPES = [
  'text', 'textarea', 'number', 'email', 'tel', 'date', 'time',
  'select', 'radio', 'checkbox', 'multiopts', 'section',
] as const
export type FormType = (typeof FORM_TYPES)[number]

export const SCOPES = ['submission', 'repeat'] as const
export type Scope = (typeof SCOPES)[number]

export const CONTROLS = ['dropdown', 'radio', 'chips', 'inline'] as const
export type Control = (typeof CONTROLS)[number]

export const STATUSES = ['draft', 'open', 'closed'] as const
export type Status = (typeof STATUSES)[number]

export const KEY_PATTERN = /^[a-z][a-z0-9_]*$/

export const MAX_SHEET_COLUMNS = 52

// `form` タブのヘッダー（1行 = 1部品）
export const FORM_HEADER = [
  'key', 'label', 'type', 'required', 'required_if', 'visible_if', 'help', 'placeholder',
  'group', 'order', 'span', 'control', 'min', 'max', 'pattern', 'scope', 'column', 'enabled', 'frame_max',
] as const

// `options` タブのヘッダー
export const OPTIONS_HEADER = ['item_key', 'order', 'value', 'label', 'note', 'default'] as const

// `meta` タブの key/value
export const META_KEYS = ['title', 'description', 'status', 'deadline', 'thankyou_text', 'closed_text', 'max_repeat_rows', 'send_mail', 'mail_from', 'mail_kind', 'invite_text', 'correction_days'] as const

/** 締切後（status=closed）の案内が空のときの既定文言。公開画面はこの値にフォールバックする */
export const DEFAULT_CLOSED_TEXT = '受付は終了しました。ご協力ありがとうございました。'

/** 確認メールの種類（meta の `mail_kind`）。フォームはイベント参加の受付だけでなく情報収集の用途もあるため、
 *  受信メールを「招待状（QR 付き受付券）」か「受付通知（内容のコピーのみ・QR なし）」で切り替える */
export type MailKind = 'invitation' | 'confirmation'
/** 招待状（mail_kind=invitation）のメッセージが空のときの既定文言。meta の `invite_text` で上書きする */
export const DEFAULT_INVITE_TEXT = 'お申し込みありがとうございます。当日は添付のQRコードをご提示ください。'

// 繰り返し枠自体の表示条件を書く動的 key（`frame_if.<枠名>` = `key=値1,値2`）
export const FRAME_IF_PREFIX = 'frame_if.'

// 繰り返し枠の入れ子先を書く動的 key（`frame_in.<繰り返し枠名>` = `<親の出し分け枠名>`）。
// 親枠の表示/非表示に追従する（出し分け枠の入れ子＝出し分け枠の親は不可 — メンテ complexity を避けるため1階層のみ）
export const FRAME_IN_PREFIX = 'frame_in.'

export interface FormItem {
  key: string
  label: string
  type: FormType
  required: boolean
  requiredIf: string
  visibleIf: string
  help: string
  placeholder: string
  group: string
  order: number | null
  span: '' | '1' | '2' | '3'
  control: '' | Control
  min: number | null
  max: number | null
  pattern: string
  scope: Scope
  column: string
  enabled: boolean
  /** 繰り返し枠の行数上限（枠単位。同一枠の項目は同じ値を書く）。null = 上限なし。meta.max_repeat_rows は全枠の合計上限 */
  frameMax: number | null
}

export interface OptionItem {
  itemKey: string
  order: number | null
  value: string
  label: string
  note: string
  default: boolean
}

export interface FormMeta {
  title: string
  /** 記入画面の上部（h1 直下・灰色の枠カード）に出す説明・注意事項。改行そのまま表示（旧 `form_note` はここに統合） */
  description: string
  status: Status
  /** 締切（meta の `deadline`）。`YYYY-MM-DD`（その日 23:59 日本時間）か `YYYY-MM-DD HH:mm`（日本時間）なら
   *  期限超過で自動クローズ（status=closed へ同期）する。書式が読めない自由テキストは表示のままとし強制しない */
  deadline: string
  /** 訂正受付期間（日）（meta の `correction_days`）。締切から何日間は受付コード入力による訂正（再提出）を
   *  受け付けるか。空・0以下なら訂正受付なし。締切の書式が読めないなら訂正受付も開かない（基準がないため） */
  correctionDays: number | null
  thankyouText: string
  /** 締切後（status=closed）のフォームを訪れた人に表示する文言。空なら DEFAULT_CLOSED_TEXT にフォールバック */
  closedText: string
  maxRepeatRows: number | null
  /** 確認メールを送るか（meta の `send_mail`）。true なら宛先はシステムメール欄（key `mail`・保存列名「メール」）が担当する。
   *  フォーム作成者は自分でメール欄を作る必要はない — ビルダーのチェックでシステムが欄を自動用意する */
  sendMail: boolean
  /** 確認メールの差出人住所（meta の `mail_from`）。フォームごとに所掌担当の差出人を選べる（design.md §4）。
   *  空なら中継がテナントの既定アカウント（mail_account default=true）で解決する */
  mailFrom: string
  /** 確認メールの種類（meta の `mail_kind`）。`invitation`（既定・招待状: QR 添付＋完了画面にも QR）か
   *  `confirmation`（受付通知: 内容のコピーのみ・QR なし）。send_mail=false なら無意味 */
  mailKind: MailKind
  /** 招待状（mail_kind=invitation）のメッセージ本文（meta の `invite_text`）。空なら DEFAULT_INVITE_TEXT にフォールバック */
  inviteText: string
  /** 繰り返し枠自体の表示条件（meta の `frame_if.<枠名>` = `key=値1,値2`）。条件が成立しないなら枠は表示も保存もされない */
  frameIfs: Record<string, string>
  /** 繰り返し枠の入れ子先（meta の `frame_in.<繰り返し枠名>` = `<親の出し分け枠名>`）。親枠が非表示なら入れ子の枠も非表示（行も検証も保存もされない） */
  frameParents: Record<string, string>
  /** 受付コードの先頭桁（meta の `reception_prefix`・1–9）。フォーム作成時に固定し、以降の受付コードはこの値を使う。
   *  event_code を変更しても受付コードの先頭桁が変わらないようにするため（shared/reception.ts の prefixOverride）。
   *  空・不正値は null（従来どおり tenant+code から導く。code 変更機能より前に作られた既存フォーム用） */
  receptionPrefix: number | null
  /** テナントのブランド名（meta の `brand_name`）。公開回答ページのヘッダー表示用。
   *  テナント情報は RLS のため公開側から直接読めない（§5）ため、作成時・ビルダー保存時にサーバーが
   *  テナントからスナップショットしてフォーム meta に写す。ビルダーでは編集しない。空なら出さない */
  brandName?: string
  /** テナントのブランドアイコン URL（meta の `brand_icon_url`）。brandName と同じタイミングでスナップショットする */
  brandIconUrl?: string
}

export interface Issue {
  code: string
  key: string
  message: string
}

// ---- シート行 ⇄ オブジェクト ----

function parseBool(v: string | boolean | undefined): boolean {
  if (typeof v === 'boolean') return v
  if (v === undefined || v === '') return false
  return v === 'true'
}

function parseNum(v: string | number | undefined): number | null {
  if (typeof v === 'number') return v
  if (v === undefined || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

/** `form` タブの行配列から定義オブジェクトを作る */
/** シート行（1行目ヘッダー）を header の key/value レコード配列に変換する（parseFormRows/parseOptionRows 入力用） */
export function zipRows(header: readonly string[], rows: unknown[][]): Record<string, string>[] {
  return rows.slice(1).map((r) => {
    const o: Record<string, string> = {}
    header.forEach((h, i) => {
      o[h] = typeof r[i] === 'string' ? r[i] : r[i] === undefined || r[i] === null ? '' : String(r[i])
    })
    return o
  })
}

export function parseFormRows(rows: Record<string, string>[]): FormItem[] {
  return rows.map((r) => ({
    key: (r.key ?? '').trim(),
    label: r.label ?? '',
    type: (r.type ?? 'text') as FormType,
    required: parseBool(r.required),
    requiredIf: (r.required_if ?? '').trim(),
    visibleIf: (r.visible_if ?? '').trim(),
    help: r.help ?? '',
    placeholder: r.placeholder ?? '',
    group: r.group ?? '',
    order: parseNum(r.order),
    span: (r.span ?? '') as FormItem['span'],
    control: (r.control ?? '') as FormItem['control'],
    min: parseNum(r.min),
    max: parseNum(r.max),
    pattern: r.pattern ?? '',
    scope: (r.scope || 'submission') as Scope,
    column: (r.column ?? r.key ?? '').trim(),
    enabled: r.enabled === undefined || r.enabled === '' ? true : parseBool(r.enabled),
    frameMax: parseNum(r.frame_max),
  }))
}

/** 定義オブジェクトを `form` タブの行配列に戻す（シート書き込み用） */
export function formRows(items: FormItem[]): string[][] {
  return items.map((it) => FORM_HEADER.map((h) => {
    switch (h) {
      case 'required': return it.required ? 'true' : 'false'
      case 'enabled': return it.enabled ? 'true' : 'false'
      case 'frame_max': return it.frameMax === null ? '' : String(it.frameMax)
      case 'order': return it.order === null ? '' : String(it.order)
      case 'min': return it.min === null ? '' : String(it.min)
      case 'max': return it.max === null ? '' : String(it.max)
      case 'required_if': return it.requiredIf
      case 'visible_if': return it.visibleIf
      default: return String((it as unknown as Record<string, unknown>)[h] ?? '')
    }
  }))
}

export function parseOptionRows(rows: Record<string, string>[]): OptionItem[] {
  return rows.map((r) => ({
    itemKey: (r.item_key ?? '').trim(),
    order: parseNum(r.order),
    value: r.value ?? '',
    label: r.label ?? '',
    note: r.note ?? '',
    default: parseBool(r.default),
  }))
}

export function optionRows(options: OptionItem[]): string[][] {
  return options.map((o) => [
    o.itemKey, o.order === null ? '' : String(o.order), o.value, o.label, o.note, o.default ? 'true' : 'false',
  ])
}

export function parseMeta(pairs: Record<string, string>): FormMeta {
  // 繰り返し枠の表示条件は `frame_if.<枠名>` の key/value（動的 key。Sheets から直接書ける）
  const frameIfs: Record<string, string> = {}
  // 繰り返し枠の入れ子先は `frame_in.<繰り返し枠名>` = `<親の出し分け枠名>`（同じく動的 key）
  const frameParents: Record<string, string> = {}
  for (const [k, v] of Object.entries(pairs)) {
    if (k.startsWith(FRAME_IF_PREFIX)) {
      const frame = k.slice(FRAME_IF_PREFIX.length).trim()
      const cond = (v ?? '').trim()
      if (frame && cond) frameIfs[frame] = cond
    } else if (k.startsWith(FRAME_IN_PREFIX)) {
      const frame = k.slice(FRAME_IN_PREFIX.length).trim()
      const parent = (v ?? '').trim()
      if (frame && parent) frameParents[frame] = parent
    }
  }
  return {
    title: pairs.title ?? '',
    description: pairs.description ?? '',
    status: (pairs.status || 'draft') as Status,
    deadline: pairs.deadline ?? '',
    thankyouText: pairs.thankyou_text ?? '',
    closedText: pairs.closed_text ?? '',
    maxRepeatRows: parseNum(pairs.max_repeat_rows),
    sendMail: parseBool(pairs.send_mail),
    mailFrom: (pairs.mail_from ?? '').trim(),
    // mail_kind は明示 'confirmation' のときだけ確認モード。key 未設定・不正値は invitation（既定）に倒す
    mailKind: (pairs.mail_kind ?? '').trim() === 'confirmation' ? 'confirmation' : 'invitation',
    inviteText: pairs.invite_text ?? '',
    // correction_days は正の整数のみ有効（空・0以下・非数値は訂正受付なし）
    correctionDays: (() => { const n = parseNum(pairs.correction_days); return n !== null && n >= 1 ? Math.floor(n) : null })(),
    // reception_prefix は 1–9 の整数のみ有効（空・不正値は null = code 由来にフォールバック）
    receptionPrefix: (() => { const n = parseNum(pairs.reception_prefix); return n !== null && n >= 1 && n <= 9 ? Math.floor(n) : null })(),
    // ブランドはサーバーがテナントからスナップショットして書く（ビルダーでは編集しない）。key 無し・空は ''
    brandName: (pairs.brand_name ?? '').trim(),
    brandIconUrl: (pairs.brand_icon_url ?? '').trim(),
    frameIfs,
    frameParents,
  }
}

/** `meta` タブの行（1行目ヘッダー key/value）から key/value ペアを作る */

// ---- 締切（自動クローズ・訂正受付の基準） ----

const DEADLINE_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/
const DEADLINE_DATETIME_RE = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})$/

/** 締切文字列 → UTC のタイムスタンプ（ms）。書式が読めなければ null。
 *  `YYYY-MM-DD` = その日 23:59 日本時間、`YYYY-MM-DD HH:mm`（または T 区切り）= その時刻（日本時間）。
 *  日本時間（UTC+9）として解釈し、UTC ms に直して比較する */
export function parseDeadline(s: string): number | null {
  const t = String(s ?? '').trim()
  const dm = DEADLINE_DATE_RE.exec(t)
  const dt = DEADLINE_DATETIME_RE.exec(t)
  let y: number, mo: number, d: number, h: number, mi: number
  if (dm) { y = +dm[1]; mo = +dm[2]; d = +dm[3]; h = 23; mi = 59 }
  else if (dt) { y = +dt[1]; mo = +dt[2]; d = +dt[3]; h = +dt[4]; mi = +dt[5] }
  else return null
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59) return null
  // 日本時間 → UTC（-9時間）。Date.UTC は負の Hour を前日繰り込みで処理する
  return Date.UTC(y, mo - 1, d, h - 9, mi)
}

/** 締切を過ぎたか（書式が読めなければ false — 強制しない） */
export function deadlinePassed(deadline: string, now: number = Date.now()): boolean {
  const ms = parseDeadline(deadline)
  return ms !== null && ms <= now
}

/** 訂正受付の窓が開いているか: 締切（またはクローズ）済み かつ 締切から correctionDays 日以内。
 *  締切未設定・書式不明・correctionDays 未設定なら false（訂正受付なし） */
export function correctionWindowOpen(meta: FormMeta, closed: boolean, now: number = Date.now()): boolean {
  if (!closed || meta.correctionDays === null) return false
  const ms = parseDeadline(meta.deadline)
  if (ms === null) return false
  return now <= ms + meta.correctionDays * 86_400_000
}

export function metaPairs(rows: unknown[][]): Record<string, string> {
  const out: Record<string, string> = {}
  for (const r of rows.slice(1)) {
    const k = typeof r[0] === 'string' ? r[0].trim() : ''
    if (!k || k === 'key') continue
    out[k] = typeof r[1] === 'string' ? r[1] : r[1] === undefined || r[1] === null ? '' : String(r[1])
  }
  return out
}

// ---- 条件 ----

export interface ParsedCond {
  /** 条件元の item key */
  key: string
  vals: string[]
}

/** `key=v1,v2` を解釈。 incomplete（値なし・key だけ）は noCond 扱い */
export function parseCond(str: string): ParsedCond | null {
  if (!str) return null
  const [k, valsRaw] = str.split('=')
  const key = (k ?? '').trim()
  const vals = (valsRaw ?? '').split(',').map((v) => v.trim()).filter(Boolean)
  if (!key || !vals.length) return null
  return { key, vals }
}

/** 条件の評価。 data は正規化後の値 */
export function condHolds(cond: ParsedCond | null, data: Record<string, unknown>): boolean {
  if (!cond) return false
  const v = data[cond.key]
  if (Array.isArray(v)) return v.some((x) => cond.vals.includes(String(x)))
  return v !== undefined && cond.vals.includes(String(v))
}

/** 条件文字列（`key=v1,v2`）内の `oldKey` 参照を `newKey` へ書き換える（key 改名の連動用）。
 *  値が全て空になる場合は ''（条件なし）— rewriteCondValue と同じ意味論 */
export function rewriteCondKey(cond: string, oldKey: string, newKey: string): string {
  if (!cond) return cond
  const eq = cond.indexOf('=')
  if (eq < 0) return cond.trim() === oldKey ? newKey : cond
  const key = cond.slice(0, eq).trim()
  if (key !== oldKey) return cond
  const vals = cond.slice(eq + 1).split(',').map((v) => v.trim()).filter(Boolean)
  return vals.length ? `${newKey}=${vals.join(',')}` : ''
}

/** 条件文字列（`key=v1,v2`）内で `itemKey=oldVal` への参照を `itemKey=newVal` へ書き換える。
 *  値が全て無くなる場合（oldVal が唯一の値で newVal が空）は ''（条件なし）を返す。
 *  選択肢の登録値改名時に frame_if / visible_if / required_if を連動更新するために使う */
export function rewriteCondValue(cond: string, itemKey: string, oldVal: string, newVal: string): string {
  if (!cond) return cond
  const eq = cond.indexOf('=')
  if (eq < 0) return cond
  const key = cond.slice(0, eq).trim()
  if (key !== itemKey) return cond
  const vals = cond.slice(eq + 1).split(',').map((v) => v.trim()).filter(Boolean)
  const next = vals.map((v) => (v === oldVal ? newVal : v)).filter((v) => v !== '')
  return next.length ? `${key}=${next.join(',')}` : ''
}

// ---- 検証 ----

const OPTION_FAMILY: FormType[] = ['select', 'radio', 'checkbox', 'multiopts']
const INPUT_FAMILY: FormType[] = ['text', 'textarea', 'number', 'email', 'tel', 'date', 'time']

/** 1項目が回答シートに書く列名列表（section は 0） */
export function dataColumns(item: FormItem): string[] {
  if (item.type === 'section') return []
  return [item.column || item.key]
}

/** 回答シートの固定ヘッダー（design.md §2） */
export const SUBMISSION_FIXED = ['申込番号', '送信日時', 'メール', '確認メール', '状態']
export const REPEAT_FIXED = ['申込番号', '連番', '有効', 'ブロック']

/** 繰り返し枠名: `group` の値（空なら名前なしの既定枠）。同名 = 1枠（合流）、別名 = 独立の繰り返し（目的は任意） */
export function repeatBlock(item: FormItem): string {
  return item.group || ''
}

/** 枠の行数上限: 枠内の有効項目の `frame_max` の最小（ tighter wins。builder は枠ヘッダーで全項目に同一値を書く） */
export function frameLimits(items: FormItem[]): Record<string, number> {
  const out: Record<string, number> = {}
  for (const i of items) {
    if (i.scope !== 'repeat' || i.enabled === false || i.frameMax === null) continue
    const t = repeatBlock(i)
    if (out[t] === undefined || i.frameMax < out[t]) out[t] = i.frameMax
  }
  return out
}

/**
 * ヘッダー列を組み立てる。項目の column が固定名と一致する場合は**固定列に統合**する
 * （例: メールアドレス項目の column='メール' → 固定の メール 列に書く）。重複列は作らない。
 */
export function headerColumns(items: FormItem[], scope: 'submission' | 'repeat', fixed: string[]): string[] {
  const cols: string[] = []
  for (const i of items) {
    if (i.scope !== scope || i.enabled === false) continue
    for (const c of dataColumns(i)) {
      if (fixed.includes(c) || cols.includes(c)) continue
      cols.push(c)
    }
  }
  return [...fixed, ...cols]
}

/** 選択肢の取得 */
export function optionsFor(options: OptionItem[], itemKey: string): OptionItem[] {
  return options.filter((o) => o.itemKey === itemKey)
}

/** 選択肢の並び替え（同一 itemKey の範囲で）。
 *  表示順＝options 配列の順そのもの（order フィールドは並び替えに使っていない）なので、
 *  並べ替え＝配列内で同じ itemKey の隣の選択肢と入れ替えること。dir=-1 で一つ上、+1 で一つ下。
 *  端を超えて move しようとしたら何もしない。order フィールドは新しい並び順（1始まり）に揃えておく
 *  （表示順には影響しないが、シート上の一貫性を保つため）。 */
export function moveOption(options: OptionItem[], o: OptionItem, dir: -1 | 1): void {
  const sib = options.filter((x) => x.itemKey === o.itemKey)
  const pos = sib.indexOf(o)
  const target = pos + dir
  if (target < 0 || target >= sib.length) return
  const other = sib[target]
  const i1 = options.indexOf(o)
  const i2 = options.indexOf(other)
  const tmp = options[i1]
  options[i1] = options[i2]
  options[i2] = tmp
  // 新しい並び順で order を更新（1始まり）
  options.filter((x) => x.itemKey === o.itemKey).forEach((x, i) => { x.order = i + 1 })
}

export function validateDefinition(meta: FormMeta, items: FormItem[], options: OptionItem[]): Issue[] {
  const issues: Issue[] = []
  const push = (code: string, key: string, message: string) => issues.push({ code, key, message })

  if (!meta.title.trim()) push('meta_title', 'meta', 'title が必要です')
  if (!STATUSES.includes(meta.status)) push('meta_status', 'meta', `status は ${STATUSES.join('/')} のいずれか`)

  const keys = new Set<string>()
  for (const it of items) {
    if (!it.key) push('key_missing', '', 'key が必要です')
    else if (!KEY_PATTERN.test(it.key)) push('key_format', it.key, `key は ${KEY_PATTERN.source} の書式`)
    else if (keys.has(it.key)) push('key_duplicate', it.key, 'key の重複')
    keys.add(it.key)

    if (!FORM_TYPES.includes(it.type)) push('type_unknown', it.key, `未知の type: ${it.type}`)
    if (!SCOPES.includes(it.scope)) push('scope_unknown', it.key, `scope は ${SCOPES.join('/')} のいずれか`)
    if (['1', '2', '3', ''].includes(it.span) === false) push('span_unknown', it.key, 'span は 1/2/3/空')
    if (it.control && !CONTROLS.includes(it.control)) push('control_unknown', it.key, `未知の control: ${it.control}`)

    if (it.control === 'inline' && !INPUT_FAMILY.includes(it.type)) push('control_inline', it.key, 'inline は入力系の type のみ')
    if (it.control === 'chips' && !OPTION_FAMILY.includes(it.type)) push('control_chips', it.key, 'chips は選択肢系の type のみ')

    if (!OPTION_FAMILY.includes(it.type) && optionsFor(options, it.key).length) {
      push('options_unexpected', it.key, '選択肢系でない項目に options がある')
    }

    if (it.frameMax !== null) {
      if (it.scope !== 'repeat') push('frame_max_scope', it.key, 'frame_max は繰り返し枠(scope=repeat)項目のみ')
      else if (it.frameMax < 0) push('frame_max_value', it.key, 'frame_max は 0 以上の数値')
    }

    if (it.pattern) {
      try { new RegExp(it.pattern) } catch { push('pattern_invalid', it.key, `pattern が正規表現として不正: ${it.pattern}`) }
    }
  }

  // データ列名（column||key）の整合。同一スコープ・同一枠（繰り返し）での同名列は集約され値が失われる:
  // headerColumns は重複列名を除去し、submissionRowCells は列名キーの Record で後勝ちするため。
  // 固定列と同名の項目列も同様にシステム列へ潰される（submission の 'メール' はメール項目列の慣例のみ例外）。
  const seenCols = new Map<string, string>()
  for (const it of items) {
    if (it.type === 'section' || it.enabled === false || !SCOPES.includes(it.scope)) continue
    const col = it.column || it.key
    if (!col) continue
    const slot = `${it.scope}\u0000${it.scope === 'repeat' ? repeatBlock(it) : ''}\u0000${col}`
    const first = seenCols.get(slot)
    if (first !== undefined) push('column_duplicate', it.key, `データ列名「${col}」が項目 ${first} と重複しています。別の名前を推奨します（同名列は集約され一方の値が失われます）`)
    else seenCols.set(slot, it.key)
    if (it.scope === 'submission' && col === 'メール') continue // メール項目列: 固定の「メール」列へ mailValueOf が書き込む（design §2 の慣例）
    if ((it.scope === 'submission' ? SUBMISSION_FIXED : REPEAT_FIXED).includes(col)) push('column_fixed', it.key, `データ列名「${col}」はシステム固定列と同名のため入力値が集約で失われます。別の名前を推奨します`)
  }

  // 確認メール（meta.send_mail）が有効なら、宛先はシステムメール欄（key `mail`）でなければならない:
  // mailValueOf は列名「メール」の項目を引き、レート制限は key 'mail' の値を見る（design §2 / §10-7）。
  // ビルダーはチェックONでこの欄を自動用意するため、ここではシート直書き・古い草稿の整合だけを保証する。
  if (meta.sendMail) {
    const mail = items.find((it) => it.key === 'mail')
    if (!mail || mail.enabled === false) push('mail_item_missing', 'mail', '確認メールが有効ですが、宛先のメールアドレス欄（key: mail）がありません')
    else if (mail.scope !== 'submission' || mail.type !== 'email' || mail.column !== 'メール' || !mail.required) push('mail_item_invalid', 'mail', '確認メールの宛先欄（key: mail）は email 型・保存列名「メール」・必須・本体スコープでなければなりません')
    // 差出人（meta.mail_from）は任意: 空なら中継がテナントの既定アカウントで送信する。書くならメールアドレス書式にする
    if (meta.mailFrom && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(meta.mailFrom)) push('mail_from_invalid', 'meta', `差出人「${meta.mailFrom}」がメールアドレス書式ではありません（空なら既定アカウントで送信します）`)
  }

  // options の整合
  const seenValues = new Map<string, Set<string>>()
  for (const o of options) {
    const it = items.find((x) => x.key === o.itemKey)
    if (!it) { push('option_orphan', o.itemKey, 'options の item_key が form に無い'); continue }
    if (!OPTION_FAMILY.includes(it.type)) push('option_family', o.itemKey, '選択肢は選択肢系項目のみ')
    if (!o.value) push('option_value', o.itemKey, '選択肢の value が必要です')
    const set = seenValues.get(o.itemKey) ?? new Set<string>()
    if (set.has(o.value)) push('option_duplicate', o.itemKey, `選択肢 value の重複 (${o.value})`)
    set.add(o.value)
    seenValues.set(o.itemKey, set)
  }

  // 条件: 元は submission の選択肢系項目。繰り返し枠項目の条件も本体(submission)値を参照する
  const sources = items.filter((x) => x.scope === 'submission' && OPTION_FAMILY.includes(x.type))
  for (const it of items) {
    for (const field of ['visibleIf', 'requiredIf'] as const) {
      const str = it[field]
      if (!str) continue
      const cond = parseCond(str)
      if (!cond) { push('cond_incomplete', it.key, `${field} は ` + '`key=値1,値2` の形式（値未選択は条件なし）'); continue }
      const src = sources.find((s) => cond.key === s.key)
      if (!src) { push('cond_source', it.key, `${field} の条件元 ${cond.key} は submission の選択肢系項目ではありません`); continue }
      const allowed = optionsFor(options, src.key).map((o) => o.value)
      const bad = cond.vals.filter((v) => !allowed.includes(v))
      if (bad.length) push('cond_values', it.key, `${field} の値が選択肢に無い: ${bad.join(', ')}`)
    }
  }

  // 枠自体の表示条件（meta の `frame_if.<枠名>`）。枠名は定義にある繰り返し枠と本体枠（出し分け枠）、条件元は submission の選択肢系
  const repeatFrameNames = items.filter((x) => x.scope === 'repeat' && x.enabled !== false && x.type !== 'section').map(repeatBlock)
  const subFrameNames = items.filter((x) => x.scope === 'submission' && x.enabled !== false && x.type !== 'section' && x.group).map((x) => x.group)
  const frameNames = new Set([...repeatFrameNames, ...subFrameNames])
  for (const [frame, str] of Object.entries(meta.frameIfs ?? {})) {
    if (!frameNames.has(frame)) { push('frame_if_unknown', frame, `frame_if.${frame} の枠名が定義にありません（枠を改名・削除するとこの key も消えます）`); continue }
    const cond = parseCond(str)
    if (!cond) { push('cond_incomplete', frame, `frame_if.${frame} は ` + '`key=値1,値2` の形式'); continue }
    const src = sources.find((s) => cond.key === s.key)
    if (!src) { push('cond_source', frame, `frame_if.${frame} の条件元 ${cond.key} は submission の選択肢系項目ではありません`); continue }
    const allowed = optionsFor(options, src.key).map((o) => o.value)
    const bad = cond.vals.filter((v) => !allowed.includes(v))
    if (bad.length) push('cond_values', frame, `frame_if.${frame} の値が選択肢に無い: ${bad.join(', ')}`)
  }

  // 繰り返し枠の入れ子（meta の `frame_in.<繰り返し枠名>` = `<親の出し分け枠名>`）:
  //   key 側は繰り返し枠、親は出し分け枠（本体枠）であること。出し分け枠の入れ子は作らない（1階層のみ — 深ネストはメンテが難しくなるため）
  for (const [frame, parent] of Object.entries(meta.frameParents ?? {})) {
    const isRepeat = items.some((x) => x.scope === 'repeat' && x.enabled !== false && x.type !== 'section' && repeatBlock(x) === frame)
    if (!isRepeat) { push('frame_in_unknown', frame, `frame_in.${frame} の枠名が繰り返し枠として定義にありません（枠を改名・削除するとこの key も消えます）`); continue }
    const isSubFrame = items.some((x) => x.scope === 'submission' && x.enabled !== false && x.type !== 'section' && x.group === parent)
    if (!isSubFrame) { push('frame_in_parent', frame, `frame_in.${frame} の親「${parent}」は出し分け枠（scope=submission の枠）ではありません（親は本体の流れの枠を指定してください）`); continue }
    // 親自身の入れ子は不可（出し分け枠の出し分け枠は作らない — 1階層のみ）。念のため frame_in の key 側が繰り返し枠であることは上で検査済み
    if (meta.frameParents?.[parent]) push('frame_in_depth', frame, `frame_in.${frame} の親「${parent}」も入れ子されています（出し分け枠の入れ子は1階層までにしてください）`)
  }

  // 繰り返し枠と本体枠で枠名を共用すると衝突（`frame_if.<枠名>` は1 key なので両枠が同じ条件で動いてしまう。片方の改名を要求）
  for (const t of new Set(repeatFrameNames.filter((x) => x && subFrameNames.includes(x)))) {
    push('frame_scope_conflict', t, `枠名「${t}」は繰り返し枠と本体枠の両方で使われています（frame_if.${t} は1 key のため）。どちらか一方の枠名を変更してください`)
  }

  // 枠の上限: 同一枠の有効項目の frame_max が違う値なら衝突（シート手編集で起きる。builder は同一値を書く）
  const limits = frameLimits(items.filter((i) => i.enabled !== false))
  const perBlock = new Map<string, Set<number>>()
  for (const i of items) {
    if (i.scope === 'repeat' && i.enabled !== false && i.frameMax !== null) {
      const t = repeatBlock(i)
      const s = perBlock.get(t) ?? new Set<number>()
      s.add(i.frameMax)
      perBlock.set(t, s)
    }
  }
  for (const [t, s] of perBlock) {
    if (s.size > 1) push('frame_max_conflict', t, `枠 ${t} の frame_max が項目ごとに違います（${[...s].join(' / ')}）。枠名単位で1値に統一してください（有効項目の最小が上限になります）`)
  }

  // 列数上限（回答シート A:AZ = 52。固定列と同名の項目列は統合して数える）
  const subCols = headerColumns(items, 'submission', SUBMISSION_FIXED).length - SUBMISSION_FIXED.length
  const parCols = headerColumns(items, 'repeat', REPEAT_FIXED).length - REPEAT_FIXED.length
  if (subCols + 5 > MAX_SHEET_COLUMNS) push('columns_limit', '', `submission の列数が上限超過（固定5 + 項目${subCols}）`)
  if (parCols + 3 > MAX_SHEET_COLUMNS) push('columns_limit', '', `repeats（繰り返し行）の列数が上限超過（固定3 + 項目${parCols}）`)

  return issues
}
