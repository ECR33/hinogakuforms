// 記入値の検証・正規化。クライアントを信用しない（サーバ側で設定から再実行する）。
// 設計ルール（docs/design.md §4）: よみがな正規化・数字化・label→value・required_if

import type { FormItem, OptionItem, Issue } from './schema'
import { optionsFor, parseCond, condHolds, frameLimits, repeatBlock } from './schema'
import { rowBlock } from './rows'

// ---- 文字正規化 ----

/** 全角ASCII・全角スペース → 半角 */
export function toHalfWidth(s: string): string {
  let out = ''
  for (const ch of s) {
    const cp = ch.codePointAt(0)!
    if (cp >= 0xFF01 && cp <= 0xFF5E) out += String.fromCodePoint(cp - 0xFEE0)
    else if (cp === 0x3000) out += ' '
    else out += ch
  }
  return out
}

// 半角カナ → ひらがな（濁点・半濁点の合成を含む）。全角カナもひらがなへ
const HW = 'ｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄﾅﾆﾇﾈﾉﾊﾋﾌﾍﾎﾏﾐﾑﾒﾓﾔﾕﾖﾗﾘﾙﾚﾛﾝ'
const FULL = 'アイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロン'
const HW_TO_FULL = new Map<string, string>()
for (let i = 0; i < HW.length; i++) HW_TO_FULL.set(HW[i], FULL[i])
HW_TO_FULL.set(String.fromCodePoint(0xFF9C), 'ワ') // 半角 ﾜ
const VOICED_FULL = new Map<string, string>([
  ['カ', 'ガ'], ['キ', 'ギ'], ['ク', 'グ'], ['ケ', 'ゲ'], ['コ', 'ゴ'],
  ['サ', 'ザ'], ['シ', 'ジ'], ['ス', 'ズ'], ['セ', 'ゼ'], ['ソ', 'ゾ'],
  ['タ', 'ダ'], ['チ', 'ジ'], ['ツ', 'ヅ'], ['テ', 'デ'], ['ト', 'ド'],
  ['ハ', 'バ'], ['ヒ', 'ビ'], ['フ', 'ブ'], ['ヘ', 'ベ'], ['ホ', 'ボ'],
])
const HALF_FULL = new Map<string, string>([
  ['カ', 'パ'], ['キ', 'ピ'], ['ク', 'プ'], ['ケ', 'ペ'], ['コ', 'ポ'],
  ['ハ', 'パ'], ['ヒ', 'ピ'], ['フ', 'プ'], ['ヘ', 'ペ'], ['ホ', 'ポ'],
])

// カナ→ひらがなは Unicode オフセットが一定ではない（隙間位置が blocks で違う）ので explicit table
const KANA_LIST = 'アイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワヰヱンガギグゲゴザジズゼゾダデドバビブベボパピプペポァィゥェォッャュョヮヴ'
const HIRA_LIST = 'あいうえおかきくけこさしすせそたちつてとなにぬねのはひふへほまみむめもやゆよらりるれろわゐゑんがぎぐげござじずぜぞだでどばびぶべぼぱぴぷぺぽぁぃぅぇぉっゃゅょゎゔ'
const KANA_TO_HIRA = new Map<string, string>()
for (let i = 0; i < KANA_LIST.length; i++) KANA_TO_HIRA.set(KANA_LIST[i], HIRA_LIST[i])

function kanaToHiragana(s: string): string {
  const out: string[] = []
  for (const ch of [...s]) {
    const cp = ch.codePointAt(0)!
    // 濁点・半濁点（全角 U+309B/U+309C・合成 U+3099/U+309A・半角 ﾞ U+FF9E/゜ U+FF9F）は直前の（全角展開後の）カナに合成する
    const isD = ch === '゛' || cp === 0x3099 || cp === 0xFF9E
    const isH = ch === '゜' || cp === 0x309A || cp === 0xFF9F
    if (isD || isH) {
      const prev = out[out.length - 1] ?? ''
      const mapped = isH ? HALF_FULL.get(prev) : VOICED_FULL.get(prev)
      if (mapped) out[out.length - 1] = mapped
      continue // 合成できない濁点・半濁点は落とす
    }
    out.push(HW_TO_FULL.get(ch) ?? ch)
  }
  return out.map((c) => KANA_TO_HIRA.get(c) ?? c).join('')
}

/** ふりがな項目の判定（契約のヒューリスティック: key/column 名に furigana/kana を含む） */
export function isFuriganaItem(item: FormItem): boolean {
  const k = item.key + ' ' + item.column
  return k.includes('furigana') || k.includes('kana')
}

/** 数値化: 全角・カンマ・末尾 .0 を処理して number にする */
export function parseNumber(raw: string): number | null {
  const cleaned = toHalfWidth(raw).replace(/[,\s]/g, '')
  if (!cleaned) return null
  if (!/^-?\d+(\.\d+)?$/.test(cleaned)) return null
  const n = Number(cleaned)
  return Number.isFinite(n) ? n : null
}

// ---- 選択肢 ----

/** 送られた値（登録値 or 見える値）を登録値に直す */
export function resolveOptionValue(opts: OptionItem[], raw: string): string | null {
  const s = String(raw).trim()
  const byValue = opts.find((o) => o.value === s)
  if (byValue) return byValue.value
  const byLabel = opts.find((o) => o.label === s)
  return byLabel ? byLabel.value : null
}

// ---- 正規化・検証 ----

export interface SubmissionResult {
  ok: boolean
  /** submission 側の正規化値 */
  values: Record<string, unknown>
  /** 繰り返し行ごとの正規化値 */
  repeats: Record<string, unknown>[]
  issues: Issue[]
}

function normalizeItem(item: FormItem, options: OptionItem[], raw: unknown): { value?: unknown; issue?: Issue } {
  switch (item.type) {
    case 'section':
      return {}
    case 'textarea':
      return { value: typeof raw === 'string' ? raw.trim() : undefined }
    case 'text': {
      if (typeof raw !== 'string') return {}
      const t = raw.trim()
      return { value: isFuriganaItem(item) ? kanaToHiragana(t) : t }
    }
    case 'number': {
      const n = parseNumber(String(raw ?? ''))
      if (String(raw ?? '') !== '' && n === null) return { issue: { code: 'value_number', key: item.key, message: `${item.label}: 数値に変換できません` } }
      return { value: n ?? undefined }
    }
    case 'email': {
      const t = toHalfWidth(String(raw ?? '')).trim().toLowerCase()
      if (t && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t)) return { issue: { code: 'value_email', key: item.key, message: `${item.label}: メールアドレスの形式が不正です` } }
      return { value: t || undefined }
    }
    case 'tel': {
      const t = toHalfWidth(String(raw ?? '')).replace(/[\s\-]/g, '')
      if (t && !/^\d+$/.test(t)) return { issue: { code: 'value_tel', key: item.key, message: `${item.label}: 電話番号は数字のみです` } }
      return { value: t || undefined }
    }
    case 'date': {
      const t = toHalfWidth(String(raw ?? '')).trim()
      if (t && !/^\d{4}-\d{2}-\d{2}$/.test(t)) return { issue: { code: 'value_date', key: item.key, message: `${item.label}: 日付の形式が不正です` } }
      return { value: t || undefined }
    }
    case 'time': {
      const t = toHalfWidth(String(raw ?? '')).trim()
      if (t && !/^\d{2}:\d{2}$/.test(t)) return { issue: { code: 'value_invalid', key: item.key, message: `${item.label}: 時刻の形式が不正です` } }
      return { value: t || undefined }
    }
    case 'select':
    case 'radio': {
      if (raw === undefined || raw === null || raw === '') return { value: undefined }
      const v = resolveOptionValue(optionsFor(options, item.key), String(raw))
      if (v === null) return { issue: { code: 'value_option', key: item.key, message: `${item.label}: 選択肢の値ではありません` } }
      return { value: v }
    }
    case 'checkbox':
    case 'multiopts': {
      const rawArr = Array.isArray(raw) ? raw : raw === undefined || raw === null || raw === '' ? [] : [raw]
      const vals: string[] = []
      for (const x of rawArr) {
        const v = resolveOptionValue(optionsFor(options, item.key), String(x))
        if (v === null) return { issue: { code: 'value_option', key: item.key, message: `${item.label}: 選択肢に無い値です (${x})` } }
        if (!vals.includes(v)) vals.push(v)
      }
      if (item.min !== null && vals.length < item.min) return { value: vals, issue: { code: 'value_min_count', key: item.key, message: `${item.label}: 選択数が${item.min}以上です` } }
      if (item.max !== null && vals.length > item.max) return { value: vals, issue: { code: 'value_max_count', key: item.key, message: `${item.label}: 選択数が${item.max}以内です` } }
      return { value: vals }
    }
  }
  return { value: typeof raw === 'string' ? raw.trim() : raw }
}

function isVisible(item: FormItem, root: Record<string, unknown>): boolean {
  const cond = parseCond(item.visibleIf)
  if (!cond) return true
  return condHolds(cond, root)
}

function isRequired(item: FormItem, root: Record<string, unknown>): boolean {
  return item.required || condHolds(parseCond(item.requiredIf), root)
}

function emptyValue(v: unknown): boolean {
  if (v === undefined || v === null || v === '') return true
  if (Array.isArray(v)) return v.length === 0
  return false
}

/**
 * 送信ペイロードを定義から再検証・正規化する。
 * payload: { key: raw, ..., repeats: [rowMap...] }
 * 繰り返し項目の条件は本体(root)の値を評価する。
 * 非表示枠の項目は検証されない: 繰り返し枠は行を、本体枠（出し分け枠）は項目を落とす
 *（meta.frameIfs の `frame_if.<枠名>` 条件が成立しない枠）。
 * 入れ子の繰り返し枠（meta.frameParents の `frame_in.<枠名>`）は親枠（出し分け枠）の表示にも追従する —
 * 親が非表示なら行は検証も保存もされない。
 */
export function validateSubmission(items: FormItem[], options: OptionItem[], payload: Record<string, unknown>, meta?: { maxRepeatRows: number | null; frameIfs?: Record<string, string>; frameParents?: Record<string, string> }): SubmissionResult {
  const issues: Issue[] = []
  const root: Record<string, unknown> = {}

  const submissionItems = items.filter((i) => i.enabled !== false && i.scope === 'submission')
  const repeatItems = items.filter((i) => i.enabled !== false && i.scope === 'repeat')

  // 条件の評価には正規化された条件元の値を使う。まず全 submission を正規化（issue の集約は後回し — 非表示枠の判定後）
  const norm: Array<{ item: FormItem; res: { value?: unknown; issue?: Issue } }> = []
  for (const item of submissionItems) {
    if (item.type === 'section') continue
    const raw: unknown = payload[item.key]
    const res = normalizeItem(item, options, raw)
    norm.push({ item, res })
    root[item.key] = res.value
  }

  // 本体枠（出し分け枠）: `frame_if.<枠名>` が成立しない枠は丸ごと非表示 — 枠内の項目は検証も値の保存もしない
  //（繰り返し枠の行を落とすのと同じ規則。条件は本体(root)の値で評価する）
  const subFrames = new Set(norm.filter((x) => x.item.group).map((x) => x.item.group))
  const hiddenFrames = new Set<string>()
  for (const t of subFrames) {
    const cond = parseCond(meta?.frameIfs?.[t] ?? '')
    if (cond && !condHolds(cond, root)) hiddenFrames.add(t)
  }

  // 正規化 issue: まず全部押し出す（項目順は従来どおり）。非表示枠の項目は完全スキップ（issue も値も出ない）
  for (const { item, res } of norm) {
    if (item.group && hiddenFrames.has(item.group)) continue
    if (res.issue) issues.push(res.issue)
  }

  const values: Record<string, unknown> = {}
  for (const { item, res } of norm) {
    if (item.group && hiddenFrames.has(item.group)) continue
    if (!isVisible(item, root)) continue
    const v = res.value
    if (isRequired(item, root) && emptyValue(v)) {
      issues.push({ code: 'required', key: item.key, message: `${item.label} は必須です` })
    }
    if (item.pattern && !emptyValue(v) && !new RegExp(item.pattern).test(String(v))) {
      issues.push({ code: 'pattern', key: item.key, message: `${item.label}: 書式が不正です` })
    }
    if (item.type === 'text' || item.type === 'textarea' || item.type === 'email') {
      const s = String(v ?? '')
      if (item.min !== null && s.length < item.min) issues.push({ code: 'value_min', key: item.key, message: `${item.label}: ${item.min}文字以上です` })
      if (item.max !== null && s.length > item.max) issues.push({ code: 'value_max', key: item.key, message: `${item.label}: ${item.max}文字以内です` })
    }
    if (item.type === 'number' && typeof v === 'number') {
      if (item.min !== null && v < item.min) issues.push({ code: 'value_min', key: item.key, message: `${item.label}: ${item.min}以上です` })
      if (item.max !== null && v > item.max) issues.push({ code: 'value_max', key: item.key, message: `${item.label}: ${item.max}以内です` })
    }
    if (!emptyValue(v)) values[item.key] = v
  }

  const rawRows = Array.isArray(payload.repeats) ? payload.repeats as Record<string, unknown>[] : []
  const repeats: Record<string, unknown>[] = []
  // 枠自体の表示条件（meta の `frame_if.<枠名>`）: 条件が成立しない枠の行は画面にも出ない = 検証も保存もしない
  // 入れ子の繰り返し枠（frame_in.<枠名> = 親の出し分け枠名）は親枠の非表示にも追従する（親が隠れた枠の行は残らない）
  const rows = rawRows.filter((row) => {
    const b = rowBlock(row)
    const cond = parseCond(meta?.frameIfs?.[b] ?? '')
    if (cond && !condHolds(cond, root)) return false
    const parent = meta?.frameParents?.[b]
    return !parent || !hiddenFrames.has(parent)
  })
  if (meta?.maxRepeatRows !== null && meta?.maxRepeatRows !== undefined && rows.length > meta.maxRepeatRows) {
    issues.push({ code: 'repeat_rows_max', key: 'repeats', message: `繰り返し行数の合計が${meta.maxRepeatRows}を超えています` })
  }
  // 繰り返し枠: repeat 項目の group 名（空なら名前なしの既定枠）。行は row.block で所属を決める
  const blocks = new Set(repeatItems.filter((i) => i.type !== 'section').map(repeatBlock))
  const limits = frameLimits(items) // 枠の行数上限（frame_max。未設定なら上限なし）
  const seq: Record<string, number> = {}
  for (const row of rows) {
    const block = rowBlock(row)
    seq[block] = (seq[block] ?? 0) + 1
    if (blocks.size > 0 && !blocks.has(block)) {
      issues.push({ code: 'repeat_block_unknown', key: `repeats[${block}]`, message: `繰り返し枠 ${block} は定義にありません` })
      continue
    }
    if (limits[block] !== undefined && seq[block] > limits[block]) {
      issues.push({ code: 'repeat_frame_max', key: `repeats[${block}]`, message: `繰り返し枠 ${block} の行数が${limits[block]}を超えています` })
      continue
    }
    const out: Record<string, unknown> = { block }
    const n = seq[block]
    for (const item of repeatItems) {
      if (item.type === 'section') continue
      if (repeatBlock(item) !== block) continue
      // 繰り返し枠項目の条件は本体(root)の値を評価
      if (!isVisible(item, root)) continue
      const res = normalizeItem(item, options, row[item.key])
      if (res.issue) issues.push({ ...res.issue, key: `${item.key}[${block}${n}]`, message: `${item.label} (${block}${n}): ${res.issue.message.split(': ')[1] ?? '値が不正です'}` })
      if (isRequired(item, root) && emptyValue(res.value)) {
        issues.push({ code: 'required', key: `${item.key}[${block}${n}]`, message: `${item.label} (${block}${n}) は必須です` })
      }
      if (item.pattern && !emptyValue(res.value) && !new RegExp(item.pattern).test(String(res.value))) {
        issues.push({ code: 'pattern', key: `${item.key}[${block}${n}]`, message: `${item.label} (${block}${n}): 書式が不正です` })
      }
      if (!emptyValue(res.value)) out[item.key] = res.value
    }
    repeats.push(out)
  }

  return { ok: issues.length === 0, values, repeats, issues }
}
