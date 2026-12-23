// 草稿プレビュー（テナント会員）。status に関係なく読む（保存直後の草稿なのでキャッシュ bypass）
import { findEvent, EVENT_CODE_PATTERN, TENANT_SLUG_PATTERN } from '#shared/catalog'
import { requireTenantMembership } from '../utils/auth'
import { readCatalog } from '../utils/catalog'
import { readForm } from '../utils/formRead'
import { selectStore } from '../utils/sheetStore'

export default defineEventHandler(async (event) => {
  const q = getQuery(event)
  const tenant = String(q.tenant ?? '')
  const code = String(q.code ?? '')
  if (!TENANT_SLUG_PATTERN.test(tenant) || !EVENT_CODE_PATTERN.test(code)) {
    throw createError({ statusCode: 404, statusMessage: 'フォームが見つかりません' })
  }

  const membership = await requireTenantMembership(event, tenant)
  const store = await selectStore()
  const row = findEvent(await readCatalog(store), membership.slug, code)
  if (!row) throw createError({ statusCode: 404, statusMessage: 'フォームが見つかりません' })

  const form = await readForm(store, row.spreadsheet_id, true)
  return {
    title: form.meta.title,
    description: form.meta.description,
    status: form.meta.status,
    deadline: form.meta.deadline,
    thankyou_text: form.meta.thankyouText,
    closed_text: form.meta.closedText,
    max_repeat_rows: form.meta.maxRepeatRows,
    send_mail: form.meta.sendMail,
    mail_from: form.meta.mailFrom,
    mail_kind: form.meta.mailKind,
    invite_text: form.meta.inviteText,
    correction_days: form.meta.correctionDays,
    frame_ifs: form.meta.frameIfs,
    frame_parents: form.meta.frameParents,
    sheet_url: row.spreadsheet_id.startsWith('fixture-') ? null : `https://docs.google.com/spreadsheets/d/${row.spreadsheet_id}/edit`,
    items: form.items,
    layout: form.layout,
    options: form.options,
  }
})
