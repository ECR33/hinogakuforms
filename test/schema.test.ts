import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseFormRows, formRows, parseOptionRows, parseMeta, validateDefinition, parseCond, condHolds, rewriteCondValue, rewriteCondKey, dataColumns, frameLimits, parseDeadline, deadlinePassed, correctionWindowOpen, moveOption, type FormItem, type FormMeta, type OptionItem } from '../shared/schema.ts'
import { metaTabRows } from '../shared/seed.ts'

function mkItem(key: string, type: string, extra: Partial<FormItem> = {}): FormItem {
  return {
    key, label: key, type, required: false, requiredIf: '', visibleIf: '', help: '', placeholder: '',
    group: '', order: null, span: '', control: '', min: null, max: null, pattern: '',
    scope: 'submission', column: key, enabled: true, frameMax: null, ...extra,
  } as FormItem
}

const meta: FormMeta = { title: 't', description: '', status: 'draft', deadline: '', thankyouText: '', closedText: '', maxRepeatRows: null, sendMail: false, mailFrom: '', mailKind: 'invitation', inviteText: '', correctionDays: null, receptionPrefix: null, frameIfs: {}, frameParents: {} }

test('parseFormRows: 既定値', () => {
  const rows = parseFormRows([{ key: 'name', label: '氏名', type: 'text', enabled: '' }])
  assert.equal(rows[0].enabled, true)
  assert.equal(rows[0].scope, 'submission')
  assert.equal(rows[0].column, 'name')
  assert.equal(rows[0].required, false)
  assert.equal(rows[0].order, null)
  const rows2 = parseFormRows([{ key: 'a', enabled: 'false', order: '3', min: '2' }])
  assert.equal(rows2[0].enabled, false)
  assert.equal(rows2[0].order, 3)
  assert.equal(rows2[0].min, 2)
})

test('formRows ⇄ parseFormRows 往復', () => {
  const items = [
    mkItem('name', 'text', { required: true, placeholder: 'x' }),
    mkItem('year_group', 'select', { column: 'yg' }),
    mkItem('p_name', 'text', { scope: 'repeat', requiredIf: 'classification=企業' }),
    mkItem('cls', 'select', { visibleIf: '', span: '2', order: 5, enabled: false }),
  ]
  const HEADER = ['key', 'label', 'type', 'required', 'required_if', 'visible_if', 'help', 'placeholder', 'group', 'order', 'span', 'control', 'min', 'max', 'pattern', 'scope', 'column', 'enabled', 'frame_max']
  const zipped = formRows(items).map((r) => Object.fromEntries(HEADER.map((h, i) => [h, r[i]])))
  const parsed = parseFormRows(zipped)
  assert.deepEqual(parsed, items)
})

test('validateDefinition: key 重複・書式・未知 type', () => {
  const issues = validateDefinition(meta, [mkItem('name', 'text'), mkItem('name', 'text'), mkItem('Name', 'text'), mkItem('zz', 'nope')], [])
  const codes = issues.map((i) => i.code)
  assert.ok(codes.includes('key_duplicate'))
  assert.ok(codes.includes('key_format'))
  assert.ok(codes.includes('type_unknown'))
})

test('validateDefinition: 旧 matrix control は未知の control になる（移行の指摘）', () => {
  // 旧シートに残る control:'matrix' を型アサーション経由で通し、検証が指摘することを確認
  const legacy = { ...mkItem('yg', 'select'), control: 'matrix' } as unknown as FormItem
  const issues = validateDefinition(meta, [legacy], [])
  assert.ok(issues.some((i) => i.code === 'control_unknown'))
})

test('validateDefinition: options の孤立・重複', () => {
  const items = [mkItem('cls', 'select')]
  const opts: OptionItem[] = [
    { itemKey: 'ghost', order: 1, value: 'x', label: 'x', note: '', default: false },
    { itemKey: 'cls', order: 1, value: 'a', label: 'A', note: '', default: false },
    { itemKey: 'cls', order: 2, value: 'a', label: 'A2', note: '', default: false },
  ]
  const codes = validateDefinition(meta, items, opts).map((i) => i.code)
  assert.ok(codes.includes('option_orphan'))
  assert.ok(codes.includes('option_duplicate'))
})

test('validateDefinition: 条件の形式・元・値', () => {
  const items = [
    mkItem('cls', 'select'),
    mkItem('c1', 'text', { visibleIf: 'cls=企業' }), // cls に選択肢無いならcond_values
    mkItem('c2', 'text', { visibleIf: 'ghost=x' }), // cond_source
    mkItem('c3', 'text', { visibleIf: 'cls=' }), // cond_incomplete
  ]
  const opts: OptionItem[] = [{ itemKey: 'cls', order: 1, value: '個人', label: '個人', note: '', default: false }]
  const codes = validateDefinition(meta, items, opts).map((i) => i.code)
  assert.ok(codes.includes('cond_values'))
  assert.ok(codes.includes('cond_source'))
  assert.ok(codes.includes('cond_incomplete'))
})

test('frame_max: 往復・枠上限（最小）・検証', () => {
  const items = [
    mkItem('p_a', 'text', { scope: 'repeat', group: '子', frameMax: 2 }),
    mkItem('p_b', 'text', { scope: 'repeat', group: '子' }),
  ]
  const HEADER = ['key', 'label', 'type', 'required', 'required_if', 'visible_if', 'help', 'placeholder', 'group', 'order', 'span', 'control', 'min', 'max', 'pattern', 'scope', 'column', 'enabled', 'frame_max']
  const zipped = formRows(items).map((r) => Object.fromEntries(HEADER.map((h, i) => [h, r[i]])))
  assert.deepEqual(parseFormRows(zipped), items)
  assert.deepEqual(frameLimits(items), { 子: 2 })
  assert.deepEqual(frameLimits([...items, mkItem('p_c', 'text', { scope: 'repeat', group: '子', frameMax: 1, enabled: false })]), { 子: 2 }) // 無効項目は数えない
  const codes = validateDefinition(meta, [
    mkItem('x', 'text', { frameMax: 3 }), // submission に frame_max → frame_max_scope
    mkItem('p1', 'text', { scope: 'repeat', group: '子', frameMax: 2 }),
    mkItem('p2', 'text', { scope: 'repeat', group: '子', frameMax: 5 }), // 同一枠で値が違う → frame_max_conflict
    mkItem('p3', 'text', { scope: 'repeat', group: '物', frameMax: -1 }), // → frame_max_value
  ], []).map((i) => i.code)
  assert.ok(codes.includes('frame_max_scope'))
  assert.ok(codes.includes('frame_max_conflict'))
  assert.ok(codes.includes('frame_max_value'))
})

test('validateDefinition: 繰り返し項目の条件は本体(submission)値を参照できる', () => {
  const items = [mkItem('cls', 'select'), mkItem('p_x', 'text', { scope: 'repeat', requiredIf: 'cls=企業' })]
  const opts: OptionItem[] = [{ itemKey: 'cls', order: 1, value: '企業', label: '企業', note: '', default: false }]
  assert.equal(validateDefinition(meta, items, opts).length, 0)
})

test('validateDefinition: 旧スロット書式（key__year=）は条件元エラー', () => {
  const items = [
    mkItem('yg', 'select'),
    mkItem('c', 'text', { visibleIf: 'yg__year=2' }),
  ]
  const opts: OptionItem[] = [
    { itemKey: 'yg', order: 1, value: '2', label: '2年', note: '', default: false },
  ]
  const codes = validateDefinition(meta, items, opts).map((i) => i.code)
  assert.deepEqual(codes, ['cond_source'])
})

test('validateDefinition: control・span・列数上限', () => {
  const many = Array.from({ length: 50 }, (_, i) => mkItem(`x${i}`, 'text'))
  const codes = validateDefinition(meta, [...many, mkItem('r', 'radio', { control: 'inline' }), mkItem('t', 'text', { span: '9' as FormItem['span'] })], []).map((i) => i.code)
  assert.ok(codes.includes('columns_limit'))
  assert.ok(codes.includes('control_inline'))
  assert.ok(codes.includes('span_unknown'))
})

test('parseCond / condHolds', () => {
  assert.equal(parseCond(''), null)
  assert.equal(parseCond('cls='), null)
  const c = parseCond('cls=企業,個人')
  assert.deepEqual(c, { key: 'cls', vals: ['企業', '個人'] })
  assert.ok(condHolds(c!, { cls: '企業' }))
  assert.ok(condHolds(c!, { cls: ['企業'] }))
  assert.ok(!condHolds(c!, { cls: '生徒' }))
})

test('dataColumns', () => {
  assert.deepEqual(dataColumns(mkItem('yg', 'select', { column: 'yg' })), ['yg'])
  assert.deepEqual(dataColumns(mkItem('sec', 'section')), [])
})

// ---- 枠自体の表示条件（meta の `frame_if.<枠名>`）----

test('parseMeta: frame_if.<枠名> を frameIfs に集める（空値・prefix 無しは無視）', () => {
  const m = parseMeta({ title: 't', status: 'open', 'frame_if.兄弟': 'siblings=1,2', 'frame_if.車': '', 'frame_if.': 'x=y' })
  assert.deepEqual(m.frameIfs, { 兄弟: 'siblings=1,2' })
})

test('metaTabRows: frameIfs を frame_if.<枠名> 行として書く（parseMeta と往復）', () => {
  const rows = metaTabRows({ title: 'T', description: '', status: 'open', deadline: '', thankyouText: '', maxRepeatRows: null, frameIfs: { 兄弟: 'siblings=1,2' } })
  assert.deepEqual(rows.filter((r) => r[0].startsWith('frame_if.')), [['frame_if.兄弟', 'siblings=1,2']])
  assert.equal(parseMeta(Object.fromEntries(rows.slice(1))).frameIfs['兄弟'], 'siblings=1,2')
})

test('parseMeta: reception_prefix は 1–9 の整数のみ受理（空・不正は null = code 由来にフォールバック）', () => {
  assert.equal(parseMeta({ title: 't', status: 'open', reception_prefix: '7' }).receptionPrefix, 7)
  assert.equal(parseMeta({ title: 't', status: 'open' }).receptionPrefix, null) // key 無し
  assert.equal(parseMeta({ title: 't', status: 'open', reception_prefix: '' }).receptionPrefix, null)
  assert.equal(parseMeta({ title: 't', status: 'open', reception_prefix: '0' }).receptionPrefix, null) // 0 不可（先頭桁は 1–9）
  assert.equal(parseMeta({ title: 't', status: 'open', reception_prefix: '10' }).receptionPrefix, null)
  assert.equal(parseMeta({ title: 't', status: 'open', reception_prefix: 'abc' }).receptionPrefix, null)
  // metaTabRows 経由でも往復する（ビルダー保存で消えない）
  const rows = metaTabRows({ ...meta, receptionPrefix: 5 })
  assert.equal(parseMeta(Object.fromEntries(rows.slice(1))).receptionPrefix, 5)
})

test('validateDefinition: frame_if は枠名の存在・条件元・値を検証', () => {
  const opts: OptionItem[] = [{ itemKey: 'kind', order: 1, value: '個人', label: '個人', note: '', default: false }]
  const items = [mkItem('kind', 'radio'), mkItem('p1', 'text', { scope: 'repeat', group: '兄弟' })]
  assert.deepEqual(validateDefinition({ ...meta, frameIfs: { 兄弟: 'kind=個人' } }, items, opts), [])
  assert.equal(validateDefinition({ ...meta, frameIfs: { 保護者: 'kind=個人' } }, items, opts)[0].code, 'frame_if_unknown')
  assert.equal(validateDefinition({ ...meta, frameIfs: { 兄弟: 'kind=' } }, items, opts)[0].code, 'cond_incomplete')
  assert.equal(validateDefinition({ ...meta, frameIfs: { 兄弟: 'p1=x' } }, items, opts)[0].code, 'cond_source')
  assert.equal(validateDefinition({ ...meta, frameIfs: { 兄弟: 'kind=企業' } }, items, opts)[0].code, 'cond_values')
})

// ---- 繰り返し枠の入れ子（meta の `frame_in.<繰り返し枠名>` = `<親の出し分け枠名>`）----

test('parseMeta: frame_in.<繰り返し枠名> を frameParents に集める（空値・prefix 無しは無視）', () => {
  const m = parseMeta({ title: 't', status: 'open', 'frame_in.物品': '企業情報', 'frame_in.保護者': '  ', 'frame_in.': 'x' })
  assert.deepEqual(m.frameParents, { 物品: '企業情報' })
})

test('metaTabRows: frameParents を frame_in.<枠名> 行として書く（parseMeta と往復）', () => {
  const rows = metaTabRows({ title: 'T', description: '', status: 'open', deadline: '', thankyouText: '', maxRepeatRows: null, frameIfs: {}, frameParents: { 物品: '企業情報' } })
  assert.deepEqual(rows.filter((r) => r[0].startsWith('frame_in.')), [['frame_in.物品', '企業情報']])
  assert.equal(parseMeta(Object.fromEntries(rows.slice(1))).frameParents['物品'], '企業情報')
})

test('validateDefinition: frame_in は key 側が繰り返し枠・親は出し分け枠・1階層のみ', () => {
  const opts: OptionItem[] = [{ itemKey: 'kind', order: 1, value: '個人', label: '個人', note: '', default: false }]
  const items = [
    mkItem('kind', 'radio'),
    mkItem('q1', 'text', { group: '企業情報' }), // 本体枠（出し分け枠）
    mkItem('p1', 'text', { scope: 'repeat', group: '物品' }), // 繰り返し枠
  ]
  // 正常: 繰り返し枠「物品」が出し分け枠「企業情報」の中
  assert.deepEqual(validateDefinition({ ...meta, frameParents: { 物品: '企業情報' } }, items, opts), [])
  // key 側の枠名が繰り返し枠に無い → frame_in_unknown
  assert.equal(validateDefinition({ ...meta, frameParents: { 存在しない: '企業情報' } }, items, opts)[0].code, 'frame_in_unknown')
  // 親が出し分け枠でない（本体の項目名等）→ frame_in_parent
  assert.equal(validateDefinition({ ...meta, frameParents: { 物品: 'kind' } }, items, opts)[0].code, 'frame_in_parent')
  // 親自身も入れ子指定（出し分け枠の入れ子は不可 — 1階層のみ）。key 側の entry は frame_in_unknown になるが、深さの指摘も同時に出る
  const codes = validateDefinition({ ...meta, frameParents: { 物品: '企業情報', 企業情報: '本体' } }, items, opts).map((i) => i.code)
  assert.ok(codes.includes('frame_in_depth'))
})

test('validateDefinition: frame_if は本体枠（出し分け枠）の枠名でも有効・両スコープ同名は frame_scope_conflict', () => {
  const opts: OptionItem[] = [{ itemKey: 'kind', order: 1, value: '個人', label: '個人', note: '', default: false }]
  const items = [mkItem('kind', 'radio'), mkItem('q1', 'text', { group: '追加情報' })]
  assert.deepEqual(validateDefinition({ ...meta, frameIfs: { 追加情報: 'kind=個人' } }, items, opts), [])
  // 枠名が繰り返し枠と本体枠の両方（frame_if.<枠名> は1 key）→ 指摘
  const conflict = [mkItem('kind', 'radio'), mkItem('q1', 'text', { group: '兄弟' }), mkItem('p1', 'text', { scope: 'repeat', group: '兄弟' })]
  const codes = validateDefinition({ ...meta, frameIfs: { 兄弟: 'kind=個人' } }, conflict, opts).map((i) => i.code)
  assert.ok(codes.includes('frame_scope_conflict'))
})

test('rewriteCondValue: 登録値の改名を条件へ連動反映', () => {
  // 単一値の改名
  assert.equal(rewriteCondValue('kind=企業', 'kind', '企業', '会社'), 'kind=会社')
  // 複数値のうち対象のみ書き換え
  assert.equal(rewriteCondValue('kind=企業,個人', 'kind', '企業', '法人'), 'kind=法人,個人')
  // 別項目の条件は触らない
  assert.equal(rewriteCondValue('other=企業', 'kind', '企業', '会社'), 'other=企業')
  // 空条件・'=' 無しはそのまま
  assert.equal(rewriteCondValue('', 'kind', '企業', '会社'), '')
  assert.equal(rewriteCondValue('kind', 'kind', '企業', '会社'), 'kind')
  // 値が全て無くなる（唯一の値を空へ）→ 条件なし
  assert.equal(rewriteCondValue('kind=企業', 'kind', '企業', ''), '')
  // 書き換えない場合（条件はそのまま）
  assert.equal(rewriteCondValue('kind=個人', 'kind', '企業', '会社'), 'kind=個人')
})

test('rewriteCondKey: key 改名を条件へ連動反映（builder の options/条件更新と整合）', () => {
  // 単一 key の書き換え（値はそのまま。',' は値の区切りであり複数条件ではない）
  assert.equal(rewriteCondKey('select_1=企業', 'select_1', 'shozoku'), 'shozoku=企業')
  assert.equal(rewriteCondKey('select_1=企業,個人', 'select_1', 'shozoku'), 'shozoku=企業,個人')
  // 別項目の条件は触らない
  assert.equal(rewriteCondKey('other=企業', 'select_1', 'shozoku'), 'other=企業')
  // 空条件はそのまま。'=' 無し の裸参照も key だけ改名
  assert.equal(rewriteCondKey('', 'select_1', 'shozoku'), '')
  assert.equal(rewriteCondKey('select_1', 'select_1', 'shozoku'), 'shozoku')
  // 値が空の不完全条件 → 条件なし（rewriteCondValue と同じ意味論）
  assert.equal(rewriteCondKey('select_1=', 'select_1', 'shozoku'), '')
  // 書き換えない場合（key が異なる）
  assert.equal(rewriteCondKey('kind=企業', 'select_1', 'shozoku'), 'kind=企業')
})

test('validateDefinition: データ列名の重複は拒否（同名列の集約による値消失を防ぐ）', () => {
  // 同一スコープ・同一枠での同名列 → 重複として検出
  const items = [mkItem('name_a', 'text', { column: 'よみがな' }), mkItem('name_b', 'text', { column: 'よみがな' })]
  const codes = validateDefinition(meta, items, []).map((i) => i.code)
  assert.ok(codes.includes('column_duplicate'))
  // 繰り返し枠どうしで同列名（repeats タブは共有列。行はブロックで判別できる）→ 許可
  const repItems = [
    mkItem('p_name', 'text', { scope: 'repeat', group: '兄弟', column: 'よみがな' }),
    mkItem('q_name', 'text', { scope: 'repeat', group: '家族', column: 'よみがな' }),
  ]
  assert.ok(!validateDefinition(meta, repItems, []).map((i) => i.code).includes('column_duplicate'))
  // 同一枠の繰り返し項目での同名列 → 重複として検出
  const sameBlock = [
    mkItem('p1', 'text', { scope: 'repeat', group: '兄弟', column: 'よみがな' }),
    mkItem('p2', 'text', { scope: 'repeat', group: '兄弟', column: 'よみがな' }),
  ]
  assert.ok(validateDefinition(meta, sameBlock, []).map((i) => i.code).includes('column_duplicate'))
  // 別スコープ（submission/repeats は別タブ）での同列名 → 許可
  const cross = [mkItem('a', 'text', { column: 'よみがな' }), mkItem('b', 'text', { scope: 'repeat', column: 'よみがな' })]
  assert.ok(!validateDefinition(meta, cross, []).map((i) => i.code).includes('column_duplicate'))
})

test('validateDefinition: システム固定列と同名の項目列は拒否（メール項目列の慣例のみ例外）', () => {
  assert.ok(validateDefinition(meta, [mkItem('a', 'text', { column: '状態' })], []).map((i) => i.code).includes('column_fixed'))
  // メール項目列（column='メール'）は固定「メール」列への書き込み先という design §2 の慣例 → 例外
  assert.ok(!validateDefinition(meta, [mkItem('mail', 'email', { column: 'メール' })], []).map((i) => i.code).includes('column_fixed'))
})

test('parseMeta/metaTabRows: send_mail の往復（既定 false・true は "true" として書く）', () => {
  assert.equal(parseMeta({ title: 't' }).sendMail, false)
  const rows = metaTabRows({ title: 'T', description: '', status: 'open', deadline: '', thankyouText: '', maxRepeatRows: null, sendMail: true })
  assert.equal(parseMeta(Object.fromEntries(rows.slice(1))).sendMail, true)
})

test('parseMeta/metaTabRows: mail_from の往復（既定 空・trim して保存する）', () => {
  assert.equal(parseMeta({ title: 't' }).mailFrom, '')
  const rows = metaTabRows({ title: 'T', description: '', status: 'open', deadline: '', thankyouText: '', maxRepeatRows: null, sendMail: true, mailFrom: ' info@h.example ' })
  assert.equal(parseMeta(Object.fromEntries(rows.slice(1))).mailFrom, 'info@h.example')
})

test('parseMeta/metaTabRows: mail_kind/invite_text の往復（mail_kind は既定 invitation・明示 confirmation だけ切り替わる）', () => {
  // key 未設定・不正値は invitation（既定）に倒す
  assert.equal(parseMeta({ title: 't' }).mailKind, 'invitation')
  assert.equal(parseMeta({ title: 't', mail_kind: 'unknown' }).mailKind, 'invitation')
  assert.equal(parseMeta({ title: 't', mail_kind: 'confirmation' }).mailKind, 'confirmation')
  assert.equal(parseMeta({ title: 't' }).inviteText, '')
  const rows = metaTabRows({ title: 'T', description: '', status: 'open', deadline: '', thankyouText: '', maxRepeatRows: null, mailKind: 'confirmation', inviteText: 'ご参加ありがとうございます。' })
  assert.equal(parseMeta(Object.fromEntries(rows.slice(1))).mailKind, 'confirmation')
  assert.equal(parseMeta(Object.fromEntries(rows.slice(1))).inviteText, 'ご参加ありがとうございます。')
})

test('parseMeta/metaTabRows: closed_text（締切後メッセージ）の往復（既定 空）', () => {
  assert.equal(parseMeta({ title: 't' }).closedText, '')
  const rows = metaTabRows({ title: 'T', description: '', status: 'closed', deadline: '', thankyouText: '', closedText: '受付は終了しました。', maxRepeatRows: null })
  assert.deepEqual(rows.find((r) => r[0] === 'closed_text'), ['closed_text', '受付は終了しました。'])
  assert.equal(parseMeta(Object.fromEntries(rows.slice(1))).closedText, '受付は終了しました。')
})

test('parseMeta/metaTabRows: correction_days（訂正受付期間）の往復（空・0以下・非数値は null）', () => {
  assert.equal(parseMeta({ title: 't' }).correctionDays, null)
  assert.equal(parseMeta({ title: 't', correction_days: '' }).correctionDays, null)
  assert.equal(parseMeta({ title: 't', correction_days: '0' }).correctionDays, null)
  assert.equal(parseMeta({ title: 't', correction_days: 'abc' }).correctionDays, null)
  assert.equal(parseMeta({ title: 't', correction_days: '7' }).correctionDays, 7)
  const rows = metaTabRows({ title: 'T', description: '', status: 'open', deadline: '2026-12-22', thankyouText: '', maxRepeatRows: null, correctionDays: 7 })
  assert.equal(parseMeta(Object.fromEntries(rows.slice(1))).correctionDays, 7)
})

test('parseDeadline: YYYY-MM-DD は 23:59 日本時間・HH:mm は instant・不正書式は null', () => {
  // 2026-12-22 23:59 JST = 2026-12-22T14:59Z
  assert.equal(parseDeadline('2026-12-22'), Date.UTC(2026, 11, 22, 14, 59))
  assert.equal(parseDeadline('2026-12-22 18:30'), Date.UTC(2026, 11, 22, 9, 30)) // 18:30 JST = 09:30 UTC
  assert.equal(parseDeadline('2026-12-22T18:30'), Date.UTC(2026, 11, 22, 9, 30)) // T 区切りも同じ
  assert.equal(parseDeadline('自由テキスト'), null)
  assert.equal(parseDeadline(''), null)
  assert.equal(parseDeadline('2026-13-01'), null) // 月が不正
  assert.equal(parseDeadline('2026-12-22 24:00'), null) // 時が不正
})

test('deadlinePassed/correctionWindowOpen: 締切超過と訂正の窓', () => {
  const now = Date.UTC(2026, 11, 22, 15, 0) // 2026-12-23 00:00 JST（22日の 23:59 を過ぎた）
  assert.equal(deadlinePassed('2026-12-22', now), true)
  assert.equal(deadlinePassed('2026-12-23', now), false)
  assert.equal(deadlinePassed('自由テキスト', now), false) // 書式不明は強制しない
  const m = { ...meta, deadline: '2026-12-22', correctionDays: 3 }
  // 締切から3日以内（2026-12-25 23:59 JST まで）なら訂正の窓が開く
  assert.equal(correctionWindowOpen(m, true, now), true)
  assert.equal(correctionWindowOpen(m, true, Date.UTC(2026, 11, 26, 0, 0)), false) // 4日目
  assert.equal(correctionWindowOpen(m, false, now), false) // 開いている間は訂正モードにしない
  assert.equal(correctionWindowOpen({ ...meta, deadline: '' , correctionDays: 3 }, true, now), false) // 締切なしは窓なし
  assert.equal(correctionWindowOpen({ ...meta, deadline: '自由テキスト', correctionDays: 3 }, true, now), false)
})

test('validateDefinition: 差出人（meta.mail_from）は任意・書くならメールアドレス書式', () => {
  const okItems = [mkItem('name', 'text'), mkItem('mail', 'email', { column: 'メール', required: true })]
  // 未設定（''）→ 通過（中継がテナントの既定アカウントで送信する）
  assert.deepEqual(validateDefinition({ ...meta, sendMail: true }, okItems, []), [])
  // 正しい差出人 → 通過
  assert.deepEqual(validateDefinition({ ...meta, sendMail: true, mailFrom: 'sender@example.com' }, okItems, []), [])
  // 書式不正 → mail_from_invalid
  assert.ok(validateDefinition({ ...meta, sendMail: true, mailFrom: '担当' }, okItems, []).map((i) => i.code).includes('mail_from_invalid'))
})

test('validateDefinition: 確認メール有効時は宛先がシステム欄（key mail・email 型・「メール」列・必須・本体）でなければならない', () => {
  // 宛先欄が無い → mail_item_missing
  assert.ok(validateDefinition({ ...meta, sendMail: true }, [mkItem('name', 'text')], []).map((i) => i.code).includes('mail_item_missing'))
  // 要件を満たす宛先欄 → 通過（指摘ゼロ）
  const okItems = [mkItem('name', 'text'), mkItem('mail', 'email', { column: 'メール', required: true })]
  assert.deepEqual(validateDefinition({ ...meta, sendMail: true }, okItems, []), [])
  // 保存列名違い → mail_item_invalid
  assert.ok(validateDefinition({ ...meta, sendMail: true }, [mkItem('mail', 'email', { column: 'メールアドレス', required: true })], []).map((i) => i.code).includes('mail_item_invalid'))
  // 必須でない → mail_item_invalid
  assert.ok(validateDefinition({ ...meta, sendMail: true }, [mkItem('mail', 'email', { column: 'メール' })], []).map((i) => i.code).includes('mail_item_invalid'))
  // 無効化されている → 無し扱い mail_item_missing
  assert.ok(validateDefinition({ ...meta, sendMail: true }, [mkItem('mail', 'email', { column: 'メール', required: true, enabled: false })], []).map((i) => i.code).includes('mail_item_missing'))
})

test('validateDefinition: 改名後の条件は cond_values にならない（builder の連動更新と整合）', () => {
  const opts: OptionItem[] = [
    { itemKey: 'kind', order: 1, value: '企業', label: '企業', note: '', default: false },
    { itemKey: 'kind', order: 2, value: '個人', label: '個人', note: '', default: false },
  ]
  const items = [mkItem('kind', 'radio'), mkItem('p1', 'text', { scope: 'repeat', group: '兄弟' })]
  // 値改名 企業→会社 を条件へ反映してあり、検証は通る
  const cond = rewriteCondValue('kind=企業', 'kind', '企業', '会社')
  opts[0].value = '会社'
  assert.equal(cond, 'kind=会社')
  assert.deepEqual(validateDefinition({ ...meta, frameIfs: { 兄弟: cond } }, items, opts), [])
})

test('moveOption: 同一項目の選択肢を並び替える（配列位置の入れ替え・order は新しい並びに追従）', () => {
  const opts: OptionItem[] = [
    { itemKey: 'kind', order: 1, value: '企業', label: '企業', note: '', default: false },
    { itemKey: 'kind', order: 2, value: '個人', label: '個人', note: '', default: false },
    { itemKey: 'kind', order: 3, value: 'その他', label: 'その他', note: '', default: false },
  ]
  // 「個人」（中央）を1つ上へ → 先頭になる
  moveOption(opts, opts[1], -1)
  assert.deepEqual(opts.map((o) => o.value), ['個人', '企業', 'その他'])
  // order は新しい並び順（1始まり）に揃う
  assert.deepEqual(opts.map((o) => o.order), [1, 2, 3])
  // 端での移動はnoop: 先頭の「個人」をさらに上へ
  const before = opts.map((o) => o.value)
  moveOption(opts, opts[0], -1)
  assert.deepEqual(opts.map((o) => o.value), before)
  // 末尾の「その他」を1つ下へもnoop
  moveOption(opts, opts[2], 1)
  assert.deepEqual(opts.map((o) => o.value), before)
})

test('moveOption: 他項目の選択肢には影響しない（同じ itemKey の兄弟同士でのみ入れ替え）', () => {
  const opts: OptionItem[] = [
    { itemKey: 'kind', order: 1, value: '企業', label: '企業', note: '', default: false },
    { itemKey: 'name', order: 1, value: 'x', label: 'x', note: '', default: false },
    { itemKey: 'kind', order: 2, value: '個人', label: '個人', note: '', default: false },
  ]
  // 「個人」（kind の2番目）を1つ上へ → kind 内の「企業」とだけ入れ替わり、name の位置は保たれる
  moveOption(opts, opts[2], -1)
  assert.deepEqual(opts.map((o) => o.itemKey), ['kind', 'name', 'kind'])
  assert.deepEqual(opts.map((o) => o.value), ['個人', 'x', '企業'])
  // order は項目ごとに更新される（name の order は不変）
  assert.equal(opts[0].order, 1)
  assert.equal(opts[2].order, 2)
  assert.equal(opts[1].order, 1)
})
