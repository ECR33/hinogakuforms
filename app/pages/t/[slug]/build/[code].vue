<script setup lang="ts">
// 管理画面ビルダー（テナント会員）。シート行スキーマ(meta/form/options)をその場で編集し、
// /api/form-config で保存する。キャンバスは単一順序: 本体項目・繰り返し枠(scope=repeat, group=枠名)・
// 本体枠（出し分け枠: scope=submission で group=枠名。frame_if.<枠名> の表示条件で枠丸ごと表示/非表示）が
// 配列順に交互に並ぶ。枠はドラッグで本体の流れの任意の位置に配置できる。
import type { FormItem, MailKind, OptionItem } from '#shared/schema'
import { DEFAULT_INVITE_TEXT, parseDeadline, rewriteCondKey, rewriteCondValue } from '#shared/schema'
import { compileLayout, defaultControl } from '#shared/layout'
import { randomEventCode } from '#shared/catalog'
import QrDots from '~/components/QrDots.vue'

// builder レイアウト: 記入欄の表示幅は通常コンテンツ幅を維持し、余白領域をプロパティ欄が使う
definePageMeta({ layout: 'builder' })

const route = useRoute()
const slug = String(route.params.slug ?? '')
const code = String(route.params.code ?? '')

const { data, refresh } = await useFetch('/api/form-preview', { query: { tenant: slug, code } })
// 差出人ドロップダウンの選択肢（mail_account = slack2mail のサーバ定義ページが登録する差出人セット）
const { data: mailAccountsData } = await useFetch('/api/mail-accounts', { query: { tenant: slug } })
const mailAccounts = computed(() => (mailAccountsData.value?.accounts ?? []) as Array<{ name: string; email_addr: string; is_default: boolean }>)

/** 一般ユーザーの回答リンク（公開入力画面の URL）。コピーして案内に使える。
    useRequestURL で SSR/クライアントとも同一 origin に揃え、ハイドレーション不一致を避ける */
const { origin: urlOrigin } = useRequestURL()
const formUrl = computed(() => `${urlOrigin}/t/${slug}/f/${code}`)
const urlCopied = ref(false)
async function copyFormUrl() {
  try {
    await navigator.clipboard.writeText(formUrl.value)
    urlCopied.value = true
    setTimeout(() => { urlCopied.value = false }, 2000)
  } catch {
    // クリップボード不可の環境（非 secure context 等）では手動選択を促すのみ
  }
}

/** 回答リンク QR（配荷用）。URL を打ち込ませずスキャンで開いてもらうためのもの
    （code がランダム文字列で長くなるため、QR 配信の価値が高い）。
    描画は QrDots（hinotike と同じドットスタイル・qrcode の行列を SVG に描き直す）。
    作成時の記入作業に邪魔にならないよう、既定は非表示。ボタンで開いたときだけ
    コンポーネントがマウントされ生成される。
    code 変更（リネーム）後は新しいページとしてマウントされるため、開閉状態は初期値の非表示に戻る */
const linkQrOpen = ref(false)
const linkQrFailed = ref(false)
const linkQrRef = ref<InstanceType<typeof QrDots> | null>(null)
function toggleLinkQr() {
  linkQrOpen.value = !linkQrOpen.value
  if (linkQrOpen.value) linkQrFailed.value = false
}
/** QR を PNG 化してダウンロード（描画中の SVG を canvas でラスタライズ） */
async function downloadLinkQr() {
  const png = await linkQrRef.value?.toPngDataUrl(480)
  if (!png) return
  const a = document.createElement('a')
  a.href = png
  a.download = `回答リンクQR-${code}.png`
  a.click()
}

/** 枠の所属: 繰り返し枠（group 空 = 名前なしの既定枠）または本体枠（group 非空）。同一スコープの同名項目は同一枠 */
function frameOf(it: FormItem): string | null {
  return it.scope === 'repeat' || it.group ? it.group : null
}
/** 配列順を「本体カード + 枠連続ブロック」に整える。枠(同一スコープの同一 group名)は初出位置にまとまり連続になる */
function normalizeFrames(arr: FormItem[]): FormItem[] {
  const out: FormItem[] = []
  const seen = new Set<string>()
  for (const it of arr) {
    const t = frameOf(it)
    if (t === null) { out.push(it); continue }
    const key = `${it.scope}:${t}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push(...arr.filter((x) => frameOf(x) === t && x.scope === it.scope))
  }
  return out
}
function reflow() {
  const arr = normalizeFrames(items.slice())
  items.splice(0, items.length, ...arr)
}

const items = reactive<FormItem[]>(normalizeFrames(JSON.parse(JSON.stringify(data.value?.items ?? [])) as FormItem[]))
const options = reactive<OptionItem[]>(JSON.parse(JSON.stringify(data.value?.options ?? [])))
const meta = reactive({
  title: data.value?.title ?? '',
  description: data.value?.description ?? '',
  status: data.value?.status ?? 'draft',
  deadline: data.value?.deadline ?? '',
  thankyouText: data.value?.thankyou_text ?? '',
  /** 締切後（status=closed）の案内。空なら既定文言（DEFAULT_CLOSED_TEXT）を表示する */
  closedText: data.value?.closed_text ?? '',
  maxRepeatRows: data.value?.max_repeat_rows ?? null,
  /** 確認メールを送るか（シート meta の `send_mail`）。true なら宛先欄はシステムが用意する（key mail） */
  sendMail: data.value?.send_mail ?? false,
  /** 確認メールの差出人（シート meta の `mail_from`）。フォームごとに所掌担当の差出人を選べる。
   *  空なら中継がテナントの既定アカウント（mail_account default=true）で送信する */
  mailFrom: data.value?.mail_from ?? '',
  /** 確認メールの種類（シート meta の `mail_kind`）。invitation（既定・招待状: QR 付き受付券）か
   *  confirmation（受付通知: 入力内容のコピーのみ・QR なし。情報収集のみの用途向け） */
  mailKind: (data.value?.mail_kind ?? 'invitation') as MailKind,
  /** 招待状（mail_kind=invitation）のメッセージ本文（シート meta の `invite_text`）。空なら既定文言で送信する */
  inviteText: data.value?.invite_text ?? '',
  /** 訂正受付期間（日）（シート meta の `correction_days`）。締切から何日間は受付コード入力で訂正できるか。
   *  空なら訂正受付なし。締切の書式が読めなければ訂正受付も開かない */
  correctionDays: data.value?.correction_days ?? null,
  /** 枠自体の表示条件（シート meta の `frame_if.枠名`。`key=値1,値2`） */
  frameIfs: { ...(data.value?.frame_ifs ?? {}) } as Record<string, string>,
  /** 繰り返し枠の入れ子先（シート meta の `frame_in.<繰り返し枠名>` = `<親の出し分け枠名>`）。親枠の表示/非表示に追従する */
  frameParents: { ...(data.value?.frame_parents ?? {}) } as Record<string, string>,
})

// 締切は日時型 input（手入力の打ち間違いをなくす）。meta.deadline の保存形式は
// `YYYY-MM-DD` / `YYYY-MM-DD HH:mm`（日本時間）の文字列のまま（サーバの parseDeadline と同一）
const deadlineDate = computed(() => meta.deadline.slice(0, 10))
const deadlineTime = computed(() => (meta.deadline.length > 10 ? meta.deadline.slice(11, 16) : ''))
function setDeadlineDate(v: string) {
  if (!v) { meta.deadline = ''; return } // 日付を外したら締切解除（時刻は残しても単独では無効）
  meta.deadline = deadlineTime.value ? `${v} ${deadlineTime.value}` : v
}
function setDeadlineTime(v: string) {
  if (!deadlineDate.value) return // 日付未設定なら時刻は受け付けない
  meta.deadline = v ? `${deadlineDate.value} ${v}` : deadlineDate.value
}

function frameCondOf(title: string): string { return meta.frameIfs[title] ?? '' }
function setFrameCond(title: string, raw: string) {
  const c = raw.trim()
  if (c) meta.frameIfs[title] = c
  else delete meta.frameIfs[title]
}
/** 選択肢の登録値が改名されたら条件を連動更新: itemKey への参照（frame_if / visible_if / required_if）の
 *  oldVal を newVal へ書き換える。値が全て無くなれば条件なし扱い（setFrameCond と同じ）。
 *  これにより「value を直すと保存時 cond_values（値が選択肢に無い）エラー」を防ぐ */
function syncCondOnRename(p: { itemKey: string; oldVal: string; newVal: string }) {
  const { itemKey, oldVal, newVal } = p
  for (const frame of Object.keys(meta.frameIfs)) {
    const next = rewriteCondValue(meta.frameIfs[frame], itemKey, oldVal, newVal)
    if (next === meta.frameIfs[frame]) continue
    if (next) meta.frameIfs[frame] = next
    else delete meta.frameIfs[frame]
  }
  for (const it of items) {
    const v = rewriteCondValue(it.visibleIf, itemKey, oldVal, newVal)
    if (v !== it.visibleIf) it.visibleIf = v
    const r = rewriteCondValue(it.requiredIf, itemKey, oldVal, newVal)
    if (r !== it.requiredIf) it.requiredIf = r
  }
}

/** 項目の key が改名されたら参照を連動更新: options の item_key と
 *  条件（frame_if / visibleIf / requiredIf）内の oldKey を newKey へ書き換える。
 *  選択肢の「値」改名（syncCondOnRename）と同じ流儀 — ItemEditor から blur で1回通知が来る */
function syncRefsOnKeyRename(p: { oldKey: string; newKey: string }) {
  const { oldKey, newKey } = p
  if (!oldKey || !newKey || oldKey === newKey) return
  for (const o of options) {
    if (o.itemKey === oldKey) o.itemKey = newKey
  }
  for (const it of items) {
    const v = rewriteCondKey(it.visibleIf, oldKey, newKey)
    if (v !== it.visibleIf) it.visibleIf = v
    const r = rewriteCondKey(it.requiredIf, oldKey, newKey)
    if (r !== it.requiredIf) it.requiredIf = r
  }
  for (const frame of Object.keys(meta.frameIfs)) {
    const next = rewriteCondKey(meta.frameIfs[frame], oldKey, newKey)
    if (next === meta.frameIfs[frame]) continue
    if (next) meta.frameIfs[frame] = next
    else delete meta.frameIfs[frame]
  }
}

// 確認メール（meta.send_mail）: 宛先欄はシステムが用意する（key `mail`・保存列名「メール」＝固定列に統合され、
// mailValueOf が宛先として引き、レート制限もこの key を見る）。チェックON: 既存メール欄があれば採用（key 改名の
// 連動は syncRefsOnKeyRename に任せる）、無ければ先頭に追加。OFF: その欄を削除する。
const MAIL_KEY = 'mail'
const MAIL_COLUMN = 'メール'
function ensureMailItem() {
  const existing = items.find((it) => it.key === MAIL_KEY)
  if (existing) {
    // 既に在ればシステム要件へ整える（type/保存列名/必須/スコープ/有効）
    Object.assign(existing, { type: 'email', column: MAIL_COLUMN, required: true, scope: 'submission', enabled: true })
    return
  }
  const email = items.find((it) => it.type === 'email' && it.enabled !== false)
  if (email) {
    // 作成者が自分で追加したメール欄を宛先欄として採用（参照の連動更新を先に、key 自体はその後）
    syncRefsOnKeyRename({ oldKey: email.key, newKey: MAIL_KEY })
    email.key = MAIL_KEY
    Object.assign(email, { type: 'email', column: MAIL_COLUMN, required: true, scope: 'submission', enabled: true })
    return
  }
  items.unshift({ key: MAIL_KEY, label: 'メールアドレス', type: 'email', required: true, requiredIf: '', visibleIf: '', help: '確認メールの宛先として使用します', placeholder: '例: taro@example.com', group: '', order: null, span: '1', control: '', min: null, max: null, pattern: '', scope: 'submission', column: MAIL_COLUMN, enabled: true, frameMax: null })
}
function removeMailItem() {
  const i = items.findIndex((it) => it.key === MAIL_KEY)
  if (i >= 0) items.splice(i, 1)
}
function onSendMailChange() { meta.sendMail ? ensureMailItem() : removeMailItem() }

// クラス文字列リテラル（Tailwind 内容検出）。狭い=2・半幅=3・既定/明示full=6。選択は色変化のみ（サイズは変えない）
// relative: 挿入メニューの popover をカードに固定。ドラッグ中はドロップ位置を左右縁線で示す（左=前・右=後）
// スマホ（max-sm）はキャンバスが1列のため col-span を外して全幅に戻す（暗黙列による幅崩れ防止）
const SPAN_CLASS: Record<string, string> = { '1': 'col-span-2 max-sm:col-span-1', '2': 'col-span-3 max-sm:col-span-1', '3': 'col-span-6 max-sm:col-span-1' }
const dragHint = ref<{ key: string; pos: 'before' | 'after' } | null>(null)
function cardCls(it: FormItem): string {
  const base = `card relative cursor-pointer transition-colors ${SPAN_CLASS[it.span] ?? 'col-span-6 max-sm:col-span-1'}`
  const hint = dragHint.value && dragHint.value.key === it.key
    ? (dragHint.value.pos === 'before' ? ' border-l-4 border-l-indigo-500' : ' border-r-4 border-r-indigo-500')
    : ''
  return selected.value === it ? `${base}${hint} border-indigo-500 ring-1 ring-indigo-300` : `${base}${hint}`
}
function frameCls(u: CanvasUnit): string {
  if (u.kind !== 'frame') return ''
  const hit = selected.value && u.items.includes(selected.value)
  return `relative transition-colors rounded border bg-white p-2 ${hit ? 'border-indigo-500 ring-1 ring-indigo-300' : 'border-gray-300'}`
}

const TYPE_LABELS: Record<string, string> = {
  text: '一行テキスト', textarea: '複数行', number: '数値', email: 'メール', tel: '電話', date: '日付', time: '時刻',
  select: '選択', radio: 'ラジオ', checkbox: 'チェックボックス', multiopts: '多選択', section: '見出し・説明',
}
/** 選択肢を持つ型 — 「見える値」はカード上で直接編集する（ChoiceList）。細かい設定はパネル */
const CHOICE_TYPES = ['select', 'radio', 'checkbox', 'multiopts']
function isChoiceType(it: FormItem): boolean { return CHOICE_TYPES.includes(it.type) }

type CanvasUnit = { kind: 'sub'; item: FormItem } | { kind: 'frame'; title: string; scope: 'submission' | 'repeat'; items: FormItem[] }

// キャンバス単位: 配列順そのまま。枠は初出位置に出現し、同一スコープの同一枠名の項目はまとめて連続描画
const allUnits = computed<CanvasUnit[]>(() => {
  const out: CanvasUnit[] = []
  const seen = new Set<string>()
  for (const it of items) {
    const t = frameOf(it)
    if (t === null) { out.push({ kind: 'sub', item: it }); continue }
    const key = `${it.scope}:${t}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ kind: 'frame', title: t, scope: it.scope, items: items.filter((x) => frameOf(x) === t && x.scope === it.scope) })
  }
  return out
})
// 入れ子の繰り返し枠（frame_in.<枠名> = 親の出し分け枠名）は親枠の内部に描画する（トップレベルには並べない）。
// 親が見つからない（削除された等）なら検証が指摘するまでルートに置いて直す
const canvasUnits = computed<CanvasUnit[]>(() => allUnits.value.filter((u) => {
  const p = u.kind === 'frame' && u.scope === 'repeat' ? meta.frameParents[u.title] : undefined
  return !(p && allUnits.value.some((x) => x.kind === 'frame' && x.scope === 'submission' && x.title === p))
}))
/** 出し分け枠 `parentTitle` の内部にある繰り返し枠（入れ子）。描画は親枠ブロックの中にこの順で出る */
function nestedOf(parentTitle: string): CanvasUnit[] {
  return allUnits.value.filter((u) => u.kind === 'frame' && u.scope === 'repeat' && meta.frameParents[u.title] === parentTitle)
}
/** 繰り返し枠を出し分け枠の中に入れる（meta の frame_in.<枠名> = 親）。項目は親枠の直後へ移し、実行時の描画順も視覚的な入れ子と揃える */
function nestFrame(u: CanvasUnit, parentTitle: string) {
  if (meta.frameParents[u.title] === parentTitle) return
  meta.frameParents[u.title] = parentTitle
  const arr = items.filter((x) => !u.items.includes(x))
  let last = -1
  arr.forEach((x, idx) => { if (x.scope === 'submission' && x.group === parentTitle) last = idx })
  arr.splice(last + 1, 0, ...u.items)
  items.splice(0, items.length, ...arr)
  reflow()
}
/** 入れ子を解除してルート直下の枠に戻す（項目の位置はそのまま） */
function unnestFrame(u: CanvasUnit) {
  delete meta.frameParents[u.title]
}

// 分岐条件の選択元: 選択肢を持つ submission 項目
const condSources = computed(() => {
  const out: Array<{ key: string; label: string }> = []
  for (const i of items) {
    if (i.scope !== 'submission') continue
    if (['select', 'radio', 'checkbox', 'multiopts'].includes(i.type)) out.push({ key: i.key, label: i.label })
  }
  return out
})

const selected = ref<FormItem | null>(null)
const selectedItem = computed(() => selected.value && items.includes(selected.value) ? selected.value : null)

function mkItem(type: FormItem['type'], scope: 'submission' | 'repeat'): FormItem {
  const n = items.length + 1
  const key = `${type}_${n}`
  return { key, label: type === 'section' ? '新しい見出し' : '新しい項目', type, required: false, requiredIf: '', visibleIf: '', help: '', placeholder: '', group: '', order: null, span: '', control: '', min: null, max: null, pattern: '', scope, column: key, enabled: true, frameMax: null }
}
/** 枠の行数上限（frame_max）。表示は枠内項目の最小（frameLimits と同じ規則）。本体枠は行数上限を持たない */
function frameMaxOf(u: CanvasUnit): number | null {
  const vals = u.items.map((x) => x.frameMax).filter((v): v is number => v !== null)
  return vals.length ? Math.min(...vals) : null
}
/** 枠上限を枠の全項目に同一値で書く（シート行スキーマのまま。空なら上限なし） */
function setFrameMax(u: CanvasUnit, raw: string) {
  const v = raw === '' ? null : Number(raw)
  for (const x of u.items) x.frameMax = Number.isFinite(v) ? v : null
}
/** 次の未使用枠名。枠名は繰り返し・本体の両スコープで一意（frame_if.<枠名> は1 key のため） */
function nextFrameName(scope: 'submission' | 'repeat'): string {
  const names = new Set(canvasUnits.value.filter((u) => u.kind === 'frame').map((u) => u.title))
  const prefix = scope === 'repeat' ? '繰り返し' : '枠'
  let n = 1
  let t = `${prefix}${n}`
  while (names.has(t)) { n += 1; t = `${prefix}${n}` }
  return t
}
/** 本体項目をキャンバス末尾に追加（ドラッグで位置移動） */
function addItem(type: FormItem['type']) {
  const item = mkItem(type, 'submission')
  items.push(item)
  selected.value = item
}
/** 繰り返し枠の挿入: 新 group 名の項目を1つ作る（枠名編集で改名・同名にすると合流） */
function addFrame() {
  const item = mkItem('text', 'repeat')
  item.group = nextFrameName('repeat')
  items.push(item)
  selected.value = item
}
/** 本体枠（出し分け枠）の挿入: 新 group 名の submission 項目を1つ作る。
 *  枠自体の表示条件（frame_if.<枠名>）で枠丸ごと表示/非表示 — 選択内容による質問の動的切り替えに使う */
function addSubFrame() {
  const item = mkItem('text', 'submission')
  item.group = nextFrameName('submission')
  items.push(item)
  selected.value = item
}
function addFrameItem(type: FormItem['type'], u: CanvasUnit) {
  const item = mkItem(type, u.scope)
  item.group = u.title
  const arr = items.slice()
  let last = -1
  arr.forEach((x, idx) => { if (frameOf(x) === u.title && x.scope === u.scope) last = idx })
  arr.splice(last + 1, 0, item)
  items.splice(0, items.length, ...arr)
  selected.value = item
}

// 挿入メニュー: カード/枠ヘッダーの「＋」でその単位の上に新項目/新枠を直接挿入（末尾から持ち上げる手間をなくす）
const insertMenu = ref<number | null>(null)
function toggleInsert(i: number) { insertMenu.value = insertMenu.value === i ? null : i }
/** キャンバス単位 i の先頭に対応する配列 index（i = units.lengthなら末尾） */
function unitStartIdx(i: number): number {
  const us = canvasUnits.value
  if (i >= us.length) return items.length
  const u = us[i]
  return items.indexOf(u.kind === 'sub' ? u.item : u.items[0])
}
function insertAt(i: number, type: FormItem['type']) {
  const item = mkItem(type, 'submission')
  items.splice(unitStartIdx(i), 0, item)
  selected.value = item
  insertMenu.value = null
}
function insertFrameAt(i: number) {
  const item = mkItem('text', 'repeat')
  item.group = nextFrameName('repeat')
  items.splice(unitStartIdx(i), 0, item)
  selected.value = item
  insertMenu.value = null
}
function insertSubFrameAt(i: number) {
  const item = mkItem('text', 'submission')
  item.group = nextFrameName('submission')
  items.splice(unitStartIdx(i), 0, item)
  selected.value = item
  insertMenu.value = null
}
function removeItem(it: FormItem) {
  items.splice(items.indexOf(it), 1)
  if (selected.value === it) selected.value = null
}
/** 枠の項目を1つずつ枠内で並べ替える（枠の境界越境はしない — 枠移動は枠ヘッダー、本体化はドラッグ） */
function moveItemInFrame(it: FormItem, dir: number) {
  const idx = items.indexOf(it)
  const j = idx + dir
  if (j < 0 || j >= items.length) return
  const t = frameOf(it)
  if (t === null || items[j].scope !== it.scope || frameOf(items[j]) !== t) return
  const [x] = items.splice(idx, 1)
  items.splice(j, 0, x)
}
/** キャンバス単位（本体カード or 枠全体）を前後に移動 */
function moveUnit(i: number, dir: number) {
  const us = canvasUnits.value.slice()
  const j = i + dir
  if (j < 0 || j >= us.length) return
  const [u] = us.splice(i, 1)
  us.splice(j, 0, u)
  const flat: FormItem[] = []
  for (const x of us) flat.push(...(x.kind === 'sub' ? [x.item] : x.items))
  items.splice(0, items.length, ...flat)
}
/** 枠名の改名（枠の全項目の group を変更）。同一スコープの他枠と同名なら1枠に合流 */
function renameFrame(u: CanvasUnit, raw: string) {
  const t = raw.trim()
  if (!t || t === u.title) return
  for (const x of u.items) x.group = t
  // 枠の表示条件も新しい枠名へ引っ越し（旧名の key を残すと validateDefinition が frame_if_unknown を出す）
  if (meta.frameIfs[u.title]) { meta.frameIfs[t] = meta.frameIfs[u.title]; delete meta.frameIfs[u.title] }
  // 入れ子関係も新しい枠名へ（この枠が入れ子なら key を、親なら子側の参照値を差し替え）
  if (meta.frameParents[u.title]) { meta.frameParents[t] = meta.frameParents[u.title]; delete meta.frameParents[u.title] }
  for (const k of Object.keys(meta.frameParents)) {
    if (meta.frameParents[k] === u.title) meta.frameParents[k] = t
  }
  reflow()
}
function removeFrame(u: CanvasUnit) {
  const fs = u.items
  items.splice(0, items.length, ...items.filter((x) => !fs.includes(x)))
  delete meta.frameIfs[u.title]
  // 入れ子関係の掃除: 自分の key を消し、自分を親にしていた子は入れ子解除（ルート直下の枠に戻る）
  delete meta.frameParents[u.title]
  for (const k of Object.keys(meta.frameParents)) {
    if (meta.frameParents[k] === u.title) delete meta.frameParents[k]
  }
  if (selected.value && fs.includes(selected.value)) selected.value = null
}
function setScope(it: FormItem, scope: 'submission' | 'repeat') {
  if (it.scope === scope) return
  it.scope = scope
  // 枠化: group 空なら現在位置に新枠を作る（枠名編集で改名・既存枠同名に合流）。本体化: 枠を離れる（group クリア）、位置はそのまま
  if (scope === 'repeat' && !it.group.trim()) it.group = nextFrameName('repeat')
  if (scope === 'submission') it.group = ''
  reflow()
  selected.value = it
}

// ドラッグは専用ハンドルのみ（旧ビルダーの教訓: 入力欄での文字選択と衝突させない）
let dragUnit: CanvasUnit | null = null
function dragStartUnit(u: CanvasUnit) { dragUnit = u; insertMenu.value = null }
function dragEnd() { dragUnit = null; dragHint.value = null }
/** カード上のドラッグ: マウスが上半分なら「前に挿入」、下半分なら「後に挿入」。縁線で位置を示す */
function onDragOverCard(e: DragEvent, target: FormItem) {
  if (!dragUnit) return
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
  dragHint.value = { key: target.key, pos: e.clientY < r.top + r.height / 2 ? 'before' : 'after' }
}
/** 本体カードへのドロップ: 枠の項目（繰り返し枠・本体枠）なら本体化（group クリア）、枠なら枠ごと移動。hint の前後に挿入 */
function dropOnCard(target: FormItem) {
  if (!dragUnit) return
  const pos = dragHint.value?.pos ?? 'before'
  dragHint.value = null
  if (dragUnit.kind === 'sub') {
    if (dragUnit.item === target) return
    const it = dragUnit.item
    if (it.scope === 'repeat') it.scope = 'submission'
    it.group = '' // 本体化 = 枠を離れる
    const rest = items.filter((x) => x !== it)
    rest.splice(rest.indexOf(target) + (pos === 'after' ? 1 : 0), 0, it)
    items.splice(0, items.length, ...rest)
  } else {
    if (meta.frameParents[dragUnit.title]) unnestFrame(dragUnit) // 本体の流れへのドロップすると入れ子解除（ルート直下の枠に戻る）
    const moving = dragUnit.items
    if (moving.includes(target)) return
    const rest = items.filter((x) => !moving.includes(x))
    rest.splice(rest.indexOf(target) + (pos === 'after' ? 1 : 0), 0, ...moving)
    items.splice(0, items.length, ...rest)
  }
  reflow()
}
/** 枠へのドロップ: 本体項目（他枠・他スコープの項目含む）をその枠の項目に変換（scope+group = 枠の）。枠どうしの丸ごと統合はしない。
 *  繰り返し枠の⠿を出し分け枠へドロップすると入れ子化（frame_in.<枠名> = 親。表示は親枠に追従）。出し分け枠どうしの入れ子は作らない */
function dropOnFrame(u: CanvasUnit) {
  if (!dragUnit) return
  if (dragUnit.kind === 'frame') {
    if (dragUnit.scope === 'repeat' && u.scope === 'submission' && dragUnit.title !== u.title) nestFrame(dragUnit, u.title)
    return
  }
  const it = dragUnit.item
  if (frameOf(it) === u.title && it.scope === u.scope) return
  const rest = items.filter((x) => x !== it)
  it.scope = u.scope
  it.group = u.title
  let last = -1
  rest.forEach((x, idx) => { if (frameOf(x) === u.title && x.scope === u.scope) last = idx })
  rest.splice(last + 1, 0, it)
  items.splice(0, items.length, ...rest)
  selected.value = it
  reflow()
}
/** 余白へのドロップするとキャンバス末尾 */
function dropToEnd() {
  if (!dragUnit) return
  dragHint.value = null
  if (dragUnit.kind === 'sub') {
    const it = dragUnit.item
    if (it.scope === 'repeat') it.scope = 'submission'
    it.group = '' // 本体化 = 枠を離れる
    const rest = items.filter((x) => x !== it)
    rest.push(it)
    items.splice(0, items.length, ...rest)
  } else {
    if (meta.frameParents[dragUnit.title]) unnestFrame(dragUnit) // 本体の流れへのドロップすると入れ子解除
    const moving = dragUnit.items
    const rest = items.filter((x) => !moving.includes(x))
    rest.push(...moving)
    items.splice(0, items.length, ...rest)
  }
  reflow()
}

function optsOf(itemKey: string) {
  return options.filter((o) => o.itemKey === itemKey)
}

// プレビュー（ローカル定義から compileLayout）
const previewOpen = ref(false)
const previewPayload = reactive<Record<string, unknown>>({})
const previewRepeats = reactive<Record<string, unknown>[]>([])
const previewLayout = computed(() => compileLayout(items.slice(), options.slice(), meta.frameIfs, meta.frameParents))
function startPreview() {
  for (const it of items) {
    const ds = optsOf(it.key).filter((o) => o.default)
    if (ds.length) previewPayload[it.key] = (it.type === 'checkbox' || it.type === 'multiopts') ? ds.map((o) => o.value) : ds[0].value
  }
  // 繰り返し枠のみ行を初期化（本体枠（出し分け枠）は行を持たない）。
  // 入れ子の繰り返し枠も含める — 記入画面（f/[code].vue）の初期化と同じく layout 上の全繰り返し枠に行を1つ seed する
  previewRepeats.splice(0, previewRepeats.length, ...previewLayout.value.units.filter((u) => u.kind === 'repeat').map((u) => ({ block: u.title })))
  previewOpen.value = true
}
function togglePreview() {
  if (previewOpen.value) previewOpen.value = false
  else startPreview()
}

const saveBusy = ref(false)
const saveIssues = ref<string[]>([])
async function save() {
  saveBusy.value = true
  saveIssues.value = []
  const res = await fetch('/api/form-config', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      tenant: slug,
      code,
      meta: {
        title: meta.title, description: meta.description, status: meta.status, deadline: meta.deadline,
        thankyou_text: meta.thankyouText, closed_text: meta.closedText, max_repeat_rows: meta.maxRepeatRows === null ? '' : String(meta.maxRepeatRows),
        send_mail: meta.sendMail ? 'true' : 'false',
        mail_from: meta.mailFrom,
        mail_kind: meta.mailKind,
        invite_text: meta.inviteText,
        correction_days: meta.correctionDays === null ? '' : String(meta.correctionDays),
      },
      frame_ifs: meta.frameIfs,
      frame_parents: meta.frameParents,
      items: items.map((i) => ({ ...i, min: i.min ?? '', max: i.max ?? '', order: i.order ?? '', frameMax: i.frameMax ?? '' })),
      options: options.map((o) => ({ ...o })),
    }),
  })
  const json = await res.json()
  saveBusy.value = false
  if (!res.ok) {
    const issues = (json?.data?.issues as Array<{ code: string; key: string; message: string }> | undefined) ?? []
    saveIssues.value = issues.length ? issues.map((i) => `${i.code}${i.key ? ` (${i.key})` : ''}: ${i.message}`) : [json?.statusMessage ?? '保存失敗']
    return
  }
  await refresh()
}

const resendBusy = ref(false)
const resendResult = ref('')
async function resend() {
  resendBusy.value = true
  const res = await fetch('/api/resend-mail', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ tenant: slug, code }),
  })
  const json = await res.json()
  resendBusy.value = false
  resendResult.value = res.ok ? `再送: ${json.sent}通 / 失敗: ${json.failed}通（対象 ${json.attempted}通）` : (json?.statusMessage ?? '再送失敗')
}

/** code の変更（ローテーション）。旧回答リンクは 404 になり、帳簿シート・受付コード（既存申込者の訂正用）はそのまま。
 *  用途: 締切後の再オープン時に、新しいリンクを知っている人だけ回答できるようにする（意図しない書き込み防止）。
 *  2段階確認: パネルを開く（ランダム code を表示）→「変更」で実行。成功したら新 code の編集画面へ遷移 */
const renameOpen = ref(false)
const renameNewCode = ref('')
const renameBusy = ref(false)
const renameError = ref('')
function openRename() {
  renameNewCode.value = randomEventCode()
  renameError.value = ''
  renameOpen.value = true
}
async function doRename() {
  renameBusy.value = true
  renameError.value = ''
  const res = await fetch('/api/forms-rename', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ tenant: slug, code, new_code: renameNewCode.value.trim() }),
  })
  const json = await res.json()
  renameBusy.value = false
  if (!res.ok) {
    renameError.value = json?.statusMessage ?? 'code 変更に失敗しました'
    return
  }
  await navigateTo(json.build_url ?? `/t/${slug}/build/${json.code}`)
}
</script>

<template>
  <div>
    <header class="mb-3 flex flex-wrap items-center gap-2 border-b border-gray-200 pb-2">
      <span class="font-semibold">{{ code }}</span>
      <ClearInput class="w-64" v-model="meta.title" placeholder="フォーム名" />
      <select class="field-input w-28" v-model="meta.status">
        <option value="draft">下書き</option><option value="open">公開</option><option value="closed">締切</option>
      </select>
      <!-- 保存中・再送中はボタン内にスピナー（公開画面の送信ボタンと同じ表示。無効化だけでなく処理中だと分かるように） -->
      <button class="btn-primary" :disabled="saveBusy" @click="save">
        <span v-if="saveBusy" class="spinner" aria-hidden="true"></span>{{ saveBusy ? '保存中…' : '保存' }}
      </button>
      <button class="btn" @click="togglePreview">プレビュー</button>
      <button class="btn" :disabled="resendBusy" @click="resend">
        <span v-if="resendBusy" class="spinner" aria-hidden="true"></span>{{ resendBusy ? '再送中…' : '未送信分を再送' }}
      </button>
      <a v-if="data?.sheet_url" :href="data.sheet_url" target="_blank" class="btn ml-auto">シート</a>
    </header>
    <!-- 回答リンク（一般ユーザー向け）。完成後に案内用へコピーできる。スマホでも折り返す（flex-wrap + break-all） -->
    <div class="mb-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-gray-500">
      <span class="shrink-0">回答リンク（一般ユーザー向け）</span>
      <a :href="formUrl" target="_blank" class="min-w-0 break-all font-mono text-indigo-600 underline">{{ formUrl }}</a>
      <button class="tool-btn shrink-0" @click="copyFormUrl">コピー</button>
      <button class="tool-btn shrink-0" :aria-expanded="linkQrOpen" @click="toggleLinkQr">{{ linkQrOpen ? 'QR を閉じる' : 'QR を表示' }}</button>
      <button class="tool-btn shrink-0" @click="openRename">code を変更</button>
      <span v-if="urlCopied" class="shrink-0 text-green-600">コピーしました</span>
    </div>
    <!-- 回答リンク QR: 配布用。既定は非表示（ボタンで開閉・開いたときだけ QrDots が生成）。
         URL を打ち込ませずスキャンで開いてもらう（ランダム code は長いので特に有効） -->
    <div v-if="linkQrOpen && !linkQrFailed" class="mb-2 flex flex-wrap items-center gap-3 text-xs text-gray-500">
      <QrDots ref="linkQrRef" :value="formUrl" :size="128" @failed="linkQrFailed = true" />
      <div>
        <p class="mb-1">この QR を申込者に配ってください（スキャンで回答画面が開きます。リンクの手入力が不要です）。</p>
        <button class="btn" @click="downloadLinkQr">QR 画像をダウンロード</button>
      </div>
    </div>
    <p v-else-if="linkQrOpen && linkQrFailed" class="mb-2 text-xs text-gray-500">QR 画像を表示できませんでした。上のリンクをコピーして配布してください。</p>
    <!-- code 変更（ローテーション）の確認パネル。2段階確認: 開く → 「変更」で実行。旧リンクは 404 になる旨を明記 -->
    <div v-if="renameOpen" class="mb-2 rounded border border-gray-300 bg-gray-50 p-2 text-xs">
      <p class="mb-1 font-semibold text-gray-700">code を変更しますか？（リンクのローテーション）</p>
      <p class="mb-2 text-gray-500">
        現在の回答リンクは無効（404）になります。シート・受付コード・回答データはそのままなので、
        既存の申込者は受付コードのまま訂正できます。新しいリンクを知っている人だけが回答できるようになります
        （締切後の再オープンなどで、意図しない書き込みを防ぐのに使います）。
        変更後は、新しい code の編集画面が開きます。再オープンする場合はそこで状態（公開）と締切を通常どおり設定してください。
      </p>
      <div class="flex flex-wrap items-center gap-2">
        <ClearInput class="w-48" v-model="renameNewCode" placeholder="新しい code" />
        <button class="btn" @click="openRename()">ランダム生成</button>
        <button class="btn-primary" :disabled="renameBusy || !renameNewCode.trim()" @click="doRename">
          <span v-if="renameBusy" class="spinner" aria-hidden="true"></span>{{ renameBusy ? '変更中…' : '変更する' }}
        </button>
        <button class="btn" @click="renameOpen = false">キャンセル</button>
      </div>
      <p v-if="renameError" class="mt-1 text-red-600">{{ renameError }}</p>
    </div>
    <p v-if="resendResult" class="mb-2 text-xs text-gray-600">{{ resendResult }}</p>
    <ul v-if="saveIssues.length" class="mb-3 rounded border border-red-200 bg-red-50 p-2 text-xs text-red-700">
      <li v-for="s in saveIssues" :key="s">{{ s }}</li>
    </ul>

    <!-- 上部3段のメタ（clearable・常時ラベル付き）。表示シーン: 説明・締切 = 記入画面の上部 / 完了画面・確認メールの文言 = 送信後の画面と確認メール末尾 -->
    <!-- 説明は旧「注意書き」と統合（記入画面上部の自由記述＝説明・注意事項。改行そのまま表示） -->
    <ClearInput class="mb-2" :rows="5" label="フォームの説明" placeholder="（記入画面の上部に枠で表示。注意事項・案内もここに書けます）" v-model="meta.description" />
    <!-- 締切: 日時型 input（手入力の打ち間違いをなくす）。設定済みかどうかも常に見えるようにする -->
    <div class="mb-2 flex flex-wrap items-center gap-2 text-xs text-gray-500">
      <span class="shrink-0">締切（日本時間）</span>
      <input type="date" class="field-input w-40" :value="deadlineDate" @change="setDeadlineDate($event.target.value)" aria-label="締切（日付）">
      <input type="time" class="field-input w-32" :value="deadlineTime" :disabled="!deadlineDate" @change="setDeadlineTime($event.target.value)" aria-label="締切（時刻・任意）">
      <span v-if="meta.deadline" class="rounded bg-indigo-100 px-2 py-0.5 text-indigo-700">設定済み: {{ meta.deadline }}（過ぎると自動クローズ）</span>
      <span v-else>未設定（自動クローズなし）</span>
      <button v-if="meta.deadline" class="btn" @click="meta.deadline = ''">クリア</button>
    </div>
    <!-- 訂正受付期間は締切を基準に開くため、締切未設定なら訂正受付も開かない -->
    <p v-if="meta.correctionDays !== null && !meta.deadline" class="mb-2 text-xs text-red-600">訂正受付期間が設定されていますが、締切が未設定のため訂正受付は開きません。</p>
    <!-- 旧データ等の自由テキスト締切で書式を読めない場合: 表示のみで自動クローズ・訂正受付は効かない -->
    <p v-if="meta.deadline && !parseDeadline(meta.deadline)" class="mb-2 text-xs text-red-600">締切「{{ meta.deadline }}」は書式を認識できないため、自動クローズ・訂正受付は有効になりません（YYYY-MM-DD / YYYY-MM-DD HH:mm 日本時間）</p>
    <label class="mb-2 flex items-center gap-2 text-xs text-gray-500">訂正受付期間（締切から何日間、受付コードで訂正できるか。空なら訂正受付なし）<input class="field-input w-16" type="number" min="1" :value="meta.correctionDays ?? ''" @input="meta.correctionDays = $event.target.value === '' ? null : Number($event.target.value)"></label>
    <label class="mb-2 flex items-center gap-2 text-xs text-gray-500"><input type="checkbox" class="accent-indigo-600" v-model="meta.sendMail" @change="onSendMailChange">確認メールを送る（チェックすると、宛先を入力する「メールアドレス」欄をシステムが自動で用意します。OFF にするとその欄を削除します）</label>
    <!-- 差出人（meta.mail_from）: 所掌担当ごとの差出人住所を選べる。未設定ならテナントの既定アカウントで送信する。
         注意: <label> で select を包むとラベル内のどこをクリックしても select が開くため、text は div + span に分離する（部品そのものをクリックして選ぶ） -->
    <div v-if="meta.sendMail" class="mb-2 flex flex-wrap items-center gap-2 text-xs text-gray-500">
      <span class="shrink-0">差出人（確認メールの送信元）</span>
      <select class="field-input w-56" v-model="meta.mailFrom" aria-label="差出人">
        <option value="">既定のアカウント</option>
        <option v-for="a in mailAccounts" :key="a.email_addr" :value="a.email_addr">{{ a.name || '（名称なし）' }} — {{ a.email_addr }}{{ a.is_default ? '（既定）' : '' }}</option>
      </select>
      <span v-if="meta.mailFrom && !mailAccounts.some((a) => a.email_addr === meta.mailFrom)" class="text-red-600">選択中の差出人 {{ meta.mailFrom }} は差出人一覧にありません（別のサーバ・テナントの住所、または一覧の取得失敗の可能性があります）</span>
    </div>
    <!-- 確認メールの種類（meta.mail_kind）: 参加受付のフォームは「招待状」（QR 受付券・既定）、
         情報の収集だけなら「受付通知」（内容のコピーのみ・QR なし）。申込番号はどちらでも付与する -->
    <div v-if="meta.sendMail" class="mb-2 flex flex-wrap items-center gap-2 text-xs text-gray-500">
      <span class="shrink-0">確認メールの種類</span>
      <select class="field-input w-56" v-model="meta.mailKind" aria-label="確認メールの種類">
        <option value="invitation">招待状（QR 付き受付券）</option>
        <option value="confirmation">受付通知（入力内容のコピーのみ・QR なし）</option>
      </select>
    </div>
    <!-- 招待状のメッセージ（meta.invite_text）: 招待状のときだけQR案内の文面を上書きできる。
         空なら既定の「お申し込みありがとうございます。当日は添付のQRコードをご提示ください。」が出る -->
    <ClearInput v-if="meta.sendMail && meta.mailKind === 'invitation'" class="mb-2" :rows="3" label="招待状のメッセージ（任意）" placeholder="（確認メールのQR案内の文面。空なら「お申し込みありがとうございます。当日は添付のQRコードをご提示ください。」が出ます）" v-model="meta.inviteText" />
    <ClearInput class="mb-2" :rows="2" label="完了画面・確認メールの文言" placeholder="（送信後の画面＋確認メールの末尾に表示）" v-model="meta.thankyouText" />
    <ClearInput class="mb-3" :rows="2" label="締切後のメッセージ" placeholder="（status=締切 にした後のフォームに訪問した人へ表示。空なら「受付は終了しました。ご協力ありがとうございました。」が出ます）" v-model="meta.closedText" />
    <label class="mb-4 flex items-center gap-2 text-xs text-gray-500">繰り返し行数上限（全枠の合計）<input class="field-input w-16" type="number" :value="meta.maxRepeatRows ?? ''" @input="meta.maxRepeatRows = $event.target.value === '' ? null : Number($event.target.value)"></label>

    <!-- items-stretch: aside をキャンバス高まで引き伸ばし、内側 sticky がスクロール追従する -->
    <div class="flex items-stretch gap-4 max-[76rem]:flex-col">
      <div class="grid min-w-0 flex-1 grid-cols-6 gap-2 max-sm:grid-cols-1 min-[76rem]:max-w-[45.5rem]" @dragover.prevent @drop.prevent="dropToEnd()">
        <template v-for="(u, i) in canvasUnits" :key="u.kind === 'sub' ? u.item.key : `${u.scope}:${u.title}`">
          <!-- 本体項目カード -->
          <div v-if="u.kind === 'sub'" :class="cardCls(u.item)"
               @click="selected = selected === u.item ? null : u.item"
               @dragover.prevent="onDragOverCard($event, u.item)" @drop.prevent.stop="dropOnCard(u.item)">
            <div class="mb-1 flex flex-wrap items-center gap-2 text-xs text-gray-400">
              <span class="drag-handle cursor-grab" draggable="true" @dragstart="dragStartUnit(u)" @dragend="dragEnd" @click.stop>⠿</span>
              <button class="tool-btn" @click.stop="toggleInsert(i)">＋ 上に挿入</button>
              <span>{{ TYPE_LABELS[u.item.type] }}<template v-if="u.item.control"> / {{ u.item.control }}</template></span>
              <span v-if="u.item.key === 'mail'" class="rounded bg-indigo-50 px-1 text-indigo-700">システム欄（確認メールの宛先）</span>
              <span v-if="u.item.visibleIf" class="rounded bg-amber-50 px-1 text-amber-700">表示条件 {{ u.item.visibleIf }}</span>
              <span v-if="u.item.requiredIf" class="rounded bg-amber-50 px-1 text-amber-700">必須条件 {{ u.item.requiredIf }}</span>
              <div class="ml-auto flex shrink-0 items-center gap-2">
                <button class="tool-btn" @click.stop="moveUnit(i, -1)">↑ 前へ</button>
                <button class="tool-btn" @click.stop="moveUnit(i, 1)">↓ 後へ</button>
                <button v-if="u.item.key !== 'mail'" class="tool-btn-danger" @click.stop="removeItem(u.item)">削除</button>
              </div>
            </div>
            <div v-if="insertMenu === i" class="absolute left-0 top-8 z-30 flex flex-wrap items-center gap-1 rounded border border-gray-300 bg-white p-2 shadow-md">
              <span class="text-xs text-gray-500">この上に挿入:</span>
              <button v-for="[t, l] in Object.entries(TYPE_LABELS)" :key="t" class="row-btn" @click.stop="insertAt(i, t)">{{ l }}</button>
              <button class="row-btn border-indigo-300 text-indigo-700" @click.stop="insertFrameAt(i)">＋ 繰り返し枠</button>
              <button class="row-btn border-emerald-300 text-emerald-700" @click.stop="insertSubFrameAt(i)">＋ 出し分け枠</button>
              <button class="row-btn" @click.stop="insertMenu = null">閉じる</button>
            </div>
            <!-- 見出し・説明カード: 見出し(label)と説明(help)をカード上で直接編集。公開画面では見出し=h3相当、説明はその下の複数行テキスト -->
            <template v-if="u.item.type === 'section'">
              <label class="field-label">見出し（セクション見出しとして表示）</label>
              <ClearInput class="font-semibold" v-model="u.item.label" placeholder="見出し（空なら説明だけのブロック）" />
              <label class="field-label mt-2">説明（見出しの下・続く入力欄の説明。改行そのまま表示）</label>
              <ClearInput :rows="3" v-model="u.item.help" placeholder="説明（複数行可）" />
            </template>
            <!-- 入力項目カード: ラベルはカード上で直接編集。選択肢系は「見える値」もカード上で編集（登録値・分離・既定はパネル）。他設定は右欄に出す -->
            <template v-else>
              <label class="field-label">ラベル（表示名）</label>
              <ClearInput v-model="u.item.label" placeholder="項目のラベル" />
              <ChoiceList v-if="isChoiceType(u.item)" :item="u.item" :options="options" @value-renamed="syncCondOnRename" />
              <div v-else class="pointer-events-none opacity-90 mt-1">
                <FormField :field="{ item: u.item, cols: 6, control: defaultControl(u.item) }" :options="options" :root="{}" :value="undefined" hide-label />
              </div>
            </template>
          </div>

          <!-- 枠（繰り返し枠・本体枠/出し分け枠）: 本体の流れ中的任意な位置に配置。枠ヘッダーの⠿で枠ごと移動、カードをドロップすると枠の項目 -->
          <div v-else :class="frameCls(u)" class="col-span-6 max-sm:col-span-1"
               @dragover.prevent @drop.prevent.stop="dropOnFrame(u)">
            <div class="mb-2 flex flex-wrap items-center gap-2">
              <span class="drag-handle cursor-grab" draggable="true" @dragstart="dragStartUnit(u)" @dragend="dragEnd" @click.stop>⠿</span>
              <button class="tool-btn" @click.stop="toggleInsert(i)">＋ 上に挿入</button>
              <input class="field-input w-40 text-sm font-semibold" :value="u.title" @change="renameFrame(u, ($event.target as HTMLInputElement).value)">
              <span class="text-xs text-gray-400">{{ u.scope === 'repeat' ? '行を人・物ごとに繰り返す枠' : '表示条件で枠全体を表示/非表示にする枠' }}</span>
              <!-- 入れ子指定があるのに親枠がいない場合の注意（保存すると検証が frame_in_parent を指摘する） -->
              <span v-if="meta.frameParents[u.title]" class="rounded bg-red-50 px-1 text-xs text-red-600">「{{ meta.frameParents[u.title] }}」の中に入れ子指定済み — 親枠が見つかりません（保存でエラーになります）</span>
              <label v-if="u.scope === 'repeat'" class="flex items-center gap-1 text-xs text-gray-500">行上限<input class="field-input w-14" type="number" :value="frameMaxOf(u) ?? ''" @input="setFrameMax(u, ($event.target as HTMLInputElement).value)"></label>
              <div class="ml-auto flex shrink-0 items-center gap-2">
                <button class="tool-btn" @click.stop="moveUnit(i, -1)">↑ 前へ</button>
                <button class="tool-btn" @click.stop="moveUnit(i, 1)">↓ 後へ</button>
                <button class="tool-btn-danger" @click.stop="removeFrame(u)">枠削除</button>
              </div>
            </div>
            <!-- 枠自体の出し分け: 条件元（本体の選択肢系）を選ぶ。シート meta の `frame_if.枠名` に保存される -->
            <div class="mb-2 max-w-80">
              <CondPicker :cond="frameCondOf(u.title)" :sources="condSources" :options="options" :label="'この枠の表示条件（frame_if.' + u.title + '）'" @update:cond="setFrameCond(u.title, $event)" />
            </div>
            <div v-if="insertMenu === i" class="absolute left-0 top-8 z-30 flex flex-wrap items-center gap-1 rounded border border-gray-300 bg-white p-2 shadow-md">
              <span class="text-xs text-gray-500">この上に挿入:</span>
              <button v-for="[t, l] in Object.entries(TYPE_LABELS)" :key="t" class="row-btn" @click.stop="insertAt(i, t)">{{ l }}</button>
              <button class="row-btn border-indigo-300 text-indigo-700" @click.stop="insertFrameAt(i)">＋ 繰り返し枠</button>
              <button class="row-btn border-emerald-300 text-emerald-700" @click.stop="insertSubFrameAt(i)">＋ 出し分け枠</button>
              <button class="row-btn" @click.stop="insertMenu = null">閉じる</button>
            </div>
            <div class="grid grid-cols-6 gap-2 max-sm:grid-cols-1">
              <template v-for="it in u.items" :key="it.key">
                <div :class="cardCls(it)"
                     @click="selected = selected === it ? null : it"
                     @dragover.prevent @drop.prevent.stop="dropOnFrame(u)">
                  <div class="mb-1 flex flex-wrap items-center gap-2 text-xs text-gray-400">
                    <span class="drag-handle cursor-grab" draggable="true" @dragstart="dragStartUnit({ kind: 'sub', item: it })" @dragend="dragEnd" @click.stop>⠿</span>
                    <span>{{ TYPE_LABELS[it.type] }}</span>
                    <span v-if="it.visibleIf" class="rounded bg-amber-50 px-1 text-amber-700">表示条件 {{ it.visibleIf }}</span>
                    <div class="ml-auto flex shrink-0 items-center gap-2">
                      <button class="tool-btn" @click.stop="moveItemInFrame(it, -1)">↑ 前へ</button>
                      <button class="tool-btn" @click.stop="moveItemInFrame(it, 1)">↓ 後へ</button>
                      <button v-if="it.key !== 'mail'" class="tool-btn-danger" @click.stop="removeItem(it)">削除</button>
                    </div>
                  </div>
                  <!-- 枠内の項目もラベル・選択肢（見える値）はカード上で直接編集 -->
                  <label class="field-label">ラベル（表示名）</label>
                  <ClearInput v-model="it.label" placeholder="項目のラベル" />
                  <ChoiceList v-if="isChoiceType(it)" :item="it" :options="options" @value-renamed="syncCondOnRename" />
                  <div v-else class="pointer-events-none opacity-90 mt-1">
                    <FormField :field="{ item: it, cols: 6, control: defaultControl(it) }" :options="options" :root="{}" :value="undefined" hide-label />
                  </div>
                </div>
              </template>
              <div class="col-span-6 max-sm:col-span-1 flex flex-wrap gap-2">
                <button v-for="[t, l] in Object.entries(TYPE_LABELS)" :key="t" class="row-btn" @click="addFrameItem(t, u)">{{ l }}</button>
              </div>
            </div>
            <!-- 入れ子の繰り返し枠（meta の frame_in.<枠名> = 親の出し分け枠名）: 親枠の内部に表示。公開画面でも親枠の表示/非表示に追従する（行も同様） -->
            <template v-for="c in nestedOf(u.title)" :key="`nested:${c.title}`">
              <div :class="frameCls(c)" class="mb-2 rounded border border-indigo-200 bg-indigo-50/40 p-2"
                   @dragover.prevent @drop.prevent.stop="dropOnFrame(c)">
                <div class="mb-2 flex flex-wrap items-center gap-2">
                  <span class="drag-handle cursor-grab" draggable="true" @dragstart="dragStartUnit(c)" @dragend="dragEnd" @click.stop>⠿</span>
                  <input class="field-input w-40 text-sm font-semibold" :value="c.title" @change="renameFrame(c, ($event.target as HTMLInputElement).value)">
                  <span class="rounded bg-indigo-100 px-1 text-xs text-indigo-700">出し分け枠「{{ meta.frameParents[c.title] }}」の中（表示は親に追従）</span>
                  <label class="flex items-center gap-1 text-xs text-gray-500">行上限<input class="field-input w-14" type="number" :value="frameMaxOf(c) ?? ''" @input="setFrameMax(c, ($event.target as HTMLInputElement).value)"></label>
                  <div class="ml-auto flex shrink-0 items-center gap-2">
                    <button class="tool-btn" @click.stop="unnestFrame(c)">外す</button>
                    <button class="tool-btn-danger" @click.stop="removeFrame(c)">枠削除</button>
                  </div>
                </div>
                <!-- 自前の表示条件は任意（設定してあれば 親枠の条件 + 自前の条件 両方成立で表示） -->
                <div class="mb-2 max-w-80">
                  <CondPicker :cond="frameCondOf(c.title)" :sources="condSources" :options="options" :label="'この枠の表示条件（frame_if.' + c.title + '）'" @update:cond="setFrameCond(c.title, $event)" />
                </div>
                <div class="grid grid-cols-6 gap-2 max-sm:grid-cols-1">
                  <template v-for="it in c.items" :key="it.key">
                    <div :class="cardCls(it)"
                         @click="selected = selected === it ? null : it"
                         @dragover.prevent @drop.prevent.stop="dropOnFrame(c)">
                      <div class="mb-1 flex flex-wrap items-center gap-2 text-xs text-gray-400">
                        <span class="drag-handle cursor-grab" draggable="true" @dragstart="dragStartUnit({ kind: 'sub', item: it })" @dragend="dragEnd" @click.stop>⠿</span>
                        <span>{{ TYPE_LABELS[it.type] }}</span>
                        <span v-if="it.visibleIf" class="rounded bg-amber-50 px-1 text-amber-700">表示条件 {{ it.visibleIf }}</span>
                        <div class="ml-auto flex shrink-0 items-center gap-2">
                          <button class="tool-btn" @click.stop="moveItemInFrame(it, -1)">↑ 前へ</button>
                          <button class="tool-btn" @click.stop="moveItemInFrame(it, 1)">↓ 後へ</button>
                          <button v-if="it.key !== 'mail'" class="tool-btn-danger" @click.stop="removeItem(it)">削除</button>
                        </div>
                      </div>
                      <!-- 枠内の項目もラベル・選択肢（見える値）はカード上で直接編集 -->
                      <label class="field-label">ラベル（表示名）</label>
                      <ClearInput v-model="it.label" placeholder="項目のラベル" />
                      <ChoiceList v-if="isChoiceType(it)" :item="it" :options="options" @value-renamed="syncCondOnRename" />
                      <div v-else class="pointer-events-none opacity-90 mt-1">
                        <FormField :field="{ item: it, cols: 6, control: defaultControl(it) }" :options="options" :root="{}" :value="undefined" hide-label />
                      </div>
                    </div>
                  </template>
                  <div class="col-span-6 max-sm:col-span-1 flex flex-wrap gap-2">
                    <button v-for="[t, l] in Object.entries(TYPE_LABELS)" :key="t" class="row-btn" @click="addFrameItem(t, c)">{{ l }}</button>
                  </div>
                </div>
              </div>
            </template>
          </div>
        </template>

        <div class="col-span-6 max-sm:col-span-1 mt-2 flex flex-wrap gap-2">
          <span class="text-xs text-gray-400 self-center">末尾に追加:</span>
          <button v-for="[t, l] in Object.entries(TYPE_LABELS)" :key="t" class="row-btn" @click="addItem(t)">{{ l }}</button>
          <button class="row-btn border-indigo-300 text-indigo-700" @click="addFrame">＋ 繰り返し枠</button>
          <button class="row-btn border-emerald-300 text-emerald-700" @click="addSubFrame">＋ 出し分け枠</button>
        </div>
        <p class="col-span-6 max-sm:col-span-1 text-xs leading-relaxed text-gray-400">「見出し・説明」カードはカード上で見出しと説明を直接編集します — 公開画面では見出しが h3 相当、説明はその下の複数行テキストになり、続く入力欄の説明としても表示されます（見出しを空にすると、説明だけのブロックになります）。カード/枠のヘッダー「＋ 上に挿入」でその位置に新項目・新枠を直接挿入できます（末尾から持ち上げる必要なし）。ドラッグはドロップ先カードの縁線で挿入位置を示します（左縁=前・右縁=後、カードの上半分/下半分で決まる）。カードを枠にドロップすると枠の項目になり、枠の項目を本体カードにドロップすると本体項目になります。group = 枠名（繰り返し枠と本体枠（出し分け枠）の両方 — 本体枠は frame_if.<枠名> の表示条件で枠丸ごと表示/非表示になり、選択内容による質問の動的切り替えに使う。同一スコープの同名枠は合流）。行上限は繰り返し枠のみ設定可（枠ヘッダーの行上限 = frame_max。空なら上限なし、全枠合計は meta の繰り返し行数上限）。繰り返し枠の⠿を出し分け枠へドロップすると入れ子化（meta の frame_in.<枠名> = 親。公開画面でも表示・行が親枠の表示/非表示に追従し、自前の表示条件の併用も可）。本体の流れへドロップまたは「外す」で入れ子解除（ルート直下の枠に戻る）。入れ子は1階層まで（出し分け枠どうしの入れ子は作らない）。</p>
      </div>

      <aside class="w-80 shrink-0 max-[76rem]:fixed max-[76rem]:inset-x-0 max-[76rem]:bottom-0 max-[76rem]:z-40 max-[76rem]:w-full min-[76rem]:ml-auto">
        <ItemEditor v-if="selectedItem" :item="selectedItem" :options="options" :cond-sources="condSources"
                    @close="selected = null" @scope="(s) => setScope(selectedItem!, s)" @value-renamed="syncCondOnRename" @key-renamed="syncRefsOnKeyRename" />
        <div v-else class="card sticky top-4 max-[76rem]:hidden">
          <div class="mb-2 border-b border-gray-200 pb-1 text-sm font-semibold text-gray-700">項目設定</div>
          <p class="text-xs leading-relaxed text-gray-400">カードをクリックするとここにその場編集（横幅・区画・条件・選択肢の細かい設定）が出ます。<br>ラベルや選択肢の「見える値」はカード上で直接編集できます（項目・枠内項目・見出し・説明すべて）。選択肢の登録値・ラベル分離・既定はここで編集します。<br>⠿ ハンドルで並べ替え・枠の移動。</p>
        </div>
      </aside>
    </div>

    <div v-if="previewOpen" class="fixed inset-0 z-50 overflow-y-auto bg-black/30 p-6" @click.self="previewOpen = false">
      <div class="mx-auto w-full max-w-2xl rounded-lg bg-white p-6 shadow-lg">
        <div class="mb-2 flex flex-wrap items-center justify-between gap-2">
          <span class="font-semibold">{{ meta.title }}（プレビュー・未保存）</span>
          <button class="btn" @click="previewOpen = false">閉じる</button>
        </div>
        <!-- 公開画面と同じ上部3段 + 記入画面 + 完了画面/メールの文言（プレビューで表示具合がズレないように） -->
        <FormPageHeader :title="meta.title" :description="meta.description" :deadline="meta.deadline" />
        <FormRenderer :layout="previewLayout" :options="options" :meta="{ ...meta, status: 'open' }" :payload="previewPayload" :repeats="previewRepeats" />
        <div class="mt-4 rounded border border-indigo-200 bg-indigo-50 p-3">
          <p class="mb-1 text-sm font-semibold">確認メール・完了画面（送信後に出る）</p>
          <!-- メールは send_mail=OFF なら送信しない。ON なら mail_kind に応じて中身が変わる（招待状=QR付き / 受付通知=内容コピーのみ） -->
          <template v-if="!meta.sendMail">
            <p class="whitespace-pre-line text-sm text-gray-700">確認メールは送信しません（「確認メールを送る」が OFF）。完了画面には申込番号・記入内容・右下の文言が出ます。</p>
          </template>
          <template v-else-if="meta.mailKind === 'confirmation'">
            <p class="mb-1 text-xs text-gray-500">受付通知（QR は添付しません。完了画面にも QR は出ません）</p>
            <p class="whitespace-pre-line text-sm text-gray-700">受付コード: &lt;8桁のコード&gt; / イベント: {{ meta.title }} / 入力内容のコピー</p>
          </template>
          <template v-else>
            <p class="mb-1 text-xs text-gray-500">招待状（QR 付き受付券。完了画面にも同じ QR を表示します）</p>
            <p class="whitespace-pre-line text-sm text-gray-700">{{ meta.inviteText.trim() || `（既定）${DEFAULT_INVITE_TEXT}` }}</p>
          </template>
          <p class="mt-1 whitespace-pre-line text-sm text-gray-700">{{ meta.thankyouText || '（文言が空 — 完了画面と確認メール末尾には何も出ません）' }}</p>
        </div>
        <div class="mt-3 rounded border border-gray-200 bg-gray-50 p-3">
          <p class="mb-1 text-sm font-semibold">締切後に訪問した人へ（status=締切）</p>
          <p class="whitespace-pre-line text-sm text-gray-700">{{ meta.closedText || '（既定）受付は終了しました。ご協力ありがとうございました。' }}</p>
          <p v-if="meta.correctionDays !== null && parseDeadline(meta.deadline) !== null" class="mt-2 text-xs text-gray-500">
            訂正受付: 締切から {{ meta.correctionDays }} 日間は、受付コードを入力して訂正（再提出）できます。
          </p>
          <p v-else-if="meta.correctionDays !== null" class="mt-2 text-xs text-red-600">
            訂正受付期間が設定されていますが、締切の書式が読めないため訂正受付は開きません。
          </p>
        </div>
      </div>
    </div>
  </div>
</template>
