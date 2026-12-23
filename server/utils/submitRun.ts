// submit の本体（design.md §4/§7）。シート書込み → 中継送信 → 確認メール状態の書込み。
// エンドポイント側の createError は submitRun では使わない（Error を投げて endpoint が変換）。
import { validateSubmission } from '#shared/answers'
import type { EchoLine, RepeatEcho } from '#shared/rows'
import { buildEcho, buildRepeatEcho, repeatHeader, repeatRowCells, submissionHeader, submissionRowCells } from '#shared/rows'
import { DEFAULT_INVITE_TEXT, type FormItem, type FormMeta, type Issue, type OptionItem } from '#shared/schema'
import { formatReceptionCode, receptionCode } from '#shared/reception'
import type { SheetStore } from './sheetStore'
import { envCandidates } from './sheetsClient'
import { sendRelayMail, type MailStatus } from './mailRelay'

/** §10-4 仮置き: 有効列の語 */
export const VALID_FLAG = '済'

export function columnLetter(index: number): string {
  let n = index
  let s = ''
  while (n >= 0) {
    s = String.fromCharCode(65 + (n % 26)) + s
    n = Math.floor(n / 26) - 1
  }
  return s
}

/** 確認メール本文（submit と再送で共通）。mail_kind で切り替わる（design.md §4）:
 *  invitation（招待状・既定）= 受付コード＋QR 案内（meta.invite_text・空なら既定文言）＋thankyou_text。
 *  confirmation（受付通知）= 受付コード＋入力内容のコピー＋thankyou_text（QR 案内なし）。
 *  番号行はどちらも「受付コード」（4桁ずつハイフン区切りの8桁・チェックデジット付き表示番号。shared/reception.ts）。
 *  連番がコード化できない範囲（6桁超）なら連番にフォールバックする */
export function confirmMailBody(meta: FormMeta, tenant: string, code: string, no: number, echo: EchoLine[], repeatEcho: RepeatEcho[]): string {
  // 受付コードの先頭桁: meta.reception_prefix（作成時固定）を優先。未設定なら code 由来（従来動作）
  const rc = formatReceptionCode(receptionCode(tenant, code, no, meta.receptionPrefix)) || String(no)
  const body = [
    `受付コード: ${rc}`,
    `イベント: ${meta.title} (${tenant}/${code})`,
    '',
    ...echo.map((l) => `${l.label}: ${l.text}`),
    ...repeatEcho.map((r) => `${r.label}: ${r.lines.map((l) => `${l.label}: ${l.text}`).join(' / ')}`),
    '',
  ]
  if (meta.mailKind === 'confirmation') {
    body.push(meta.thankyouText)
  } else {
    body.push(meta.inviteText.trim() || DEFAULT_INVITE_TEXT)
    body.push(meta.thankyouText)
  }
  return body.join('\n')
}

export interface SubmitInput {
  tenant: string
  code: string
  spreadsheetId: string
  items: FormItem[]
  options: OptionItem[]
  meta: FormMeta
  /** 平坦 payload（repeats は行配列） */
  payload: Record<string, unknown>
  existingNo: number | null
  /** 中継の差出人の上書き（通常は使わない。meta.mail_from を優先 — 未設定なら env MAIL_RELAY_FROM、それも無ければ ''＝中継が既定アカウントで解決） */
  mailFrom?: string
  nonce: string
}

export type SubmitResult = {
  ok: true
  no: number
  /** 受付コード（4桁ずつハイフン区切りの8桁表示番号。完了画面・メールで連番の代わりに見せる） */
  reception_code: string
  echo: EchoLine[]
  repeatEcho: RepeatEcho[]
  mail: MailStatus
  qr_payload: string
} | { ok: false; issues: Issue[] }

function mailValueOf(items: FormItem[], values: Record<string, unknown>): string {
  const hit = items.find((i) => i.scope === 'submission' && (i.column || i.key) === 'メール')
  return hit ? String(values[hit.key] ?? '') : ''
}

function submissionCells(items: FormItem[], values: Record<string, unknown>, no: number | null, mailStatus: MailStatus): string[] {
  const header = submissionHeader(items)
  const cells = submissionRowCells(values, items)
  const mail = mailValueOf(items, values)
  return header.map((col) => {
    if (col === '申込番号') return no === null ? '' : String(no)
    if (col === '送信日時') return new Date().toISOString()
    if (col === 'メール') return mail
    if (col === '確認メール') return mailStatus
    if (col === '状態') return '待'
    const v = cells[col]
    return Array.isArray(v) ? v.join(', ') : v === undefined || v === null ? '' : String(v)
  })
}

function repeatCells(items: FormItem[], row: Record<string, unknown>, no: number, seq: number): string[] {
  const header = repeatHeader(items)
  const cells = repeatRowCells(row, items)
  return header.map((col) => {
    if (col === '申込番号') return String(no)
    if (col === '連番') return String(seq)
    if (col === '有効') return VALID_FLAG
    const v = cells[col]
    return Array.isArray(v) ? v.join(', ') : v === undefined || v === null ? '' : String(v)
  })
}

/** 繰り返し行: 既存の申込番号のスロットに新行を書き、余ったスロットは空に潰す（design.md §4） */
async function writeRepeatRows(store: SheetStore, id: string, items: FormItem[], rows: Record<string, unknown>[], no: number): Promise<void> {
  const tab = await store.readTab(id, 'repeats')
  const slots: number[] = []
  tab.forEach((r, i) => {
    if (r[0] === String(no)) slots.push(i + 1)
  })
  const blanks: string[] = repeatHeader(items).map(() => '')
  for (let i = 0; i < slots.length; i++) {
    const cells = i < rows.length ? repeatCells(items, rows[i], no, i + 1) : blanks
    await store.updateRow(id, 'repeats', slots[i], cells)
  }
  for (let i = slots.length; i < rows.length; i++) {
    const app = await store.appendRow(id, 'repeats', repeatCells(items, rows[i], no, i + 1))
    // fixture/Google とも startRow は 1 起点行番号
    void app
  }
}

export async function submitRun(store: SheetStore, input: SubmitInput): Promise<SubmitResult> {
  // meta.frameIfs / frameParents も渡す（枠自体の表示条件・入れ子の親が非表示の枠の行は検証も保存もしない）
  const res = validateSubmission(input.items, input.options, input.payload, { maxRepeatRows: input.meta.maxRepeatRows, frameIfs: input.meta.frameIfs, frameParents: input.meta.frameParents })
  if (!res.ok) return { ok: false, issues: res.issues }

  const mail = mailValueOf(input.items, res.values)

  let rowNumber: number
  if (input.existingNo !== null && input.existingNo > 0) {
    // 再提出: 同じ番号行を更新（追記すると slack2mail が二度送る）
    const tab = await store.readTab(input.spreadsheetId, 'submission')
    const idx = tab.findIndex((r) => r[0] === String(input.existingNo))
    if (idx < 0) throw new Error(`既存番号 ${input.existingNo} の行がありません`)
    rowNumber = idx + 1
    await store.updateRow(input.spreadsheetId, 'submission', rowNumber, submissionCells(input.items, res.values, input.existingNo, '未送信'))
  } else {
    const app = await store.appendRow(input.spreadsheetId, 'submission', submissionCells(input.items, res.values, null, '未送信'))
    // 採番: 応答の startRow（ヘッダー1行を引く）。決打 — 並行でも番号は重複しない
    rowNumber = app.startRow
  }
  const no = rowNumber - 1

  await writeRepeatRows(store, input.spreadsheetId, input.items, res.repeats, no)

  const echo = buildEcho(input.items, input.options, res.values)
  const repeatEcho = buildRepeatEcho(input.items, input.options, res.repeats, res.values)
  const qrPayload = `${input.tenant}|${input.code}|${no}`

  const body = confirmMailBody(input.meta, input.tenant, input.code, no, echo, repeatEcho)
  // QR は招待状（mail_kind=invitation）だけの添付。受付通知（confirmation）なら添付しない
  const withQr = input.meta.mailKind === 'invitation'

  // 確認メール: meta.send_mail=false なら中継を通さない（シートには '不要' と書き、再送の対象にしない）
  const mailStatus: MailStatus = input.meta.sendMail
    ? await sendRelayMail({
        to: mail,
        subject: `【受付】${input.meta.title}`,
        body,
        // 差出人: フォームごとの meta.mail_from が優先（担当ごとに差出人を変えられる）。
        // 未設定なら env MAIL_RELAY_FROM、それも無ければ ''（中継がテナントの既定アカウント default=true で解決 — §10-10）
        from: input.meta.mailFrom || envCandidates('MAIL_RELAY_FROM')[0] || input.mailFrom || '',
        tenant: input.tenant,
        id: `${qrPayload}:${input.nonce}`,
        qr: withQr ? qrPayload : undefined,
      })
    : '不要'

  // 確認メール状態をシートに書く（メール送信状態は KV・DBテーブルを作らない）
  const mailCol = columnLetter(submissionHeader(input.items).indexOf('確認メール'))
  await store.updateRow(input.spreadsheetId, 'submission', rowNumber, submissionCells(input.items, res.values, no, mailStatus))

  // qr_payload は完了画面の QR 表示・DL にも使う。受付通知（confirmation）なら空（QR はどこにも出さない）
  return { ok: true, no, reception_code: formatReceptionCode(receptionCode(input.tenant, input.code, no, input.meta.receptionPrefix)) || String(no), echo, repeatEcho, mail: mailStatus, qr_payload: withQr ? qrPayload : '' }
}
