// 確認メール再送（テナント会員）。`確認メール = 未送信/失敗` の行を ≤20通/リクエスト。
// 本文は保存済み行から復元（echoFromRow）。中継 env 無しなら送れない（status はそのまま）。
import { EVENT_CODE_PATTERN, findEvent, TENANT_SLUG_PATTERN } from '#shared/catalog'
import { echoFromRow, buildRepeatEcho, repeatHeader, submissionHeader } from '#shared/rows'
import type { FormItem } from '#shared/schema'
import { requireTenantMembership } from '../utils/auth'
import { readCatalog } from '../utils/catalog'
import { readForm } from '../utils/formRead'
import { confirmMailBody } from '../utils/submitRun'
import { sendRelayMail } from '../utils/mailRelay'
import { envCandidates } from '../utils/sheetsClient'
import { selectStore } from '../utils/sheetStore'

export const RESEND_MAX = 20

/** repeats の保存行（フラット列）から表示用の行オブジェクト（block 付き）を作る */
function repeatRowFromCells(rowCells: string[], rowHeader: string[], items: FormItem[]): Record<string, unknown> {
  const obj: Record<string, unknown> = { block: rowCells[rowHeader.indexOf('ブロック')] || '' }
  for (const item of items) {
    if (item.scope !== 'repeat' || item.enabled === false || item.type === 'section') continue
    obj[item.key] = rowCells[rowHeader.indexOf(item.column || item.key)] ?? ''
  }
  return obj
}

export default defineEventHandler(async (event) => {
  const body = await readBody<{ tenant?: string; code?: string }>(event)
  const tenant = String(body?.tenant ?? '')
  const code = String(body?.code ?? '')
  if (!TENANT_SLUG_PATTERN.test(tenant) || !EVENT_CODE_PATTERN.test(code)) {
    throw createError({ statusCode: 400, statusMessage: 'tenant/code が不正です' })
  }

  const membership = await requireTenantMembership(event, tenant)
  const store = await selectStore()
  const row = findEvent(await readCatalog(store), membership.slug, code)
  if (!row) throw createError({ statusCode: 404, statusMessage: 'フォームが見つかりません' })
  const form = await readForm(store, row.spreadsheet_id, true)

  const header = submissionHeader(form.items)
  const statusIdx = header.indexOf('確認メール')
  const tab = await store.readTab(row.spreadsheet_id, 'submission')
  const targets = tab.slice(1)
    .filter((r) => r[statusIdx] === '未送信' || r[statusIdx] === '失敗')
    .slice(0, RESEND_MAX)

  const rowHeader = repeatHeader(form.items)
  const repTab = await store.readTab(row.spreadsheet_id, 'repeats')
  let sent = 0
  let failed = 0

  for (const r of targets) {
    const cells: Record<string, unknown> = {}
    header.forEach((h, j) => { cells[h] = r[j] ?? '' })
    const no = String(cells['申込番号'] ?? '')
    const mail = String(cells['メール'] ?? '')
    if (!no || !mail) { failed++; continue }

    const echo = echoFromRow(header, cells, form.items, form.options)
    const rows = repTab.slice(1).filter((row) => row[0] === no).map((row) => repeatRowFromCells(row, rowHeader, form.items))
    const repeatEcho = buildRepeatEcho(form.items, form.options, rows, cells)

    const status = await sendRelayMail({
      to: mail,
      subject: `【受付】${form.meta.title}`,
      body: confirmMailBody(form.meta, membership.slug, code, Number(no), echo, repeatEcho),
      // 差出人: フォームごとの meta.mail_from が優先（submit と同じ）。未設定なら env MAIL_RELAY_FROM、
      // それも無ければ ''（中継がテナントの既定アカウントで解決）
      from: form.meta.mailFrom || envCandidates('MAIL_RELAY_FROM')[0] || '',
      tenant: membership.slug,
      id: `resend:${membership.slug}:${code}:${no}`,
      // QR は招待状（mail_kind=invitation）だけ添付（submit と同じ）。受付通知なら添付しない
      qr: form.meta.mailKind === 'invitation' ? `${membership.slug}|${code}|${no}` : undefined,
    })
    if (status === '済') {
      sent++
      const cells2 = [...r]
      cells2[statusIdx] = '済'
      await store.updateRow(row.spreadsheet_id, 'submission', tab.indexOf(r) + 1, cells2)
    } else {
      failed++
    }
  }

  return { attempted: targets.length, sent, failed }
})
