// 訂正受付（参加者・認証不要）。design.md §4:
// 受付コード（8桁・4桁ずつハイフン区切りも可・チェックデジット付き）を検証し、その申込行を「事前入力済み」のフォームとして返す。
// 参加者は訂正して再提出する（submit の existingNo 経路＝同じ番号行の更新）。
// 受付中（open）でも訂正可。クローズ後は訂正期間（meta.correction_days）内だけ受け付ける。
// 総当たり対策: IP×テナントのレート制限（10/min）を Sheets 読み込みより手前に置き、受付コードの列挙による他人の申込データ取得を防ぐ。
import { EVENT_CODE_PATTERN, findEvent, TENANT_SLUG_PATTERN } from '#shared/catalog'
import { correctionWindowOpen, deadlinePassed } from '#shared/schema'
import { parseReceptionCode } from '#shared/reception'
import { repeatHeader, submissionHeader } from '#shared/rows'
import { readCatalog } from '../utils/catalog'
import { readForm } from '../utils/formRead'
import { rateLimit } from '../utils/rateLimit'
import { selectStore } from '../utils/sheetStore'

export default defineEventHandler(async (event) => {
  const body = await readBody<{ tenant?: string; code?: string; reception_code?: string }>(event)
  const tenant = String(body?.tenant ?? '')
  const code = String(body?.code ?? '')
  if (!TENANT_SLUG_PATTERN.test(tenant) || !EVENT_CODE_PATTERN.test(code)) {
    throw createError({ statusCode: 404, statusMessage: 'フォームが見つかりません' })
  }

  // 総当たり対策（submit のレート制限と同じ滑り窓。key は submit とは別の窓）
  const ip = getRequestIP(event, { xForwardedFor: true }) ?? 'unknown'
  if (!rateLimit(`correction|${tenant}|${ip}`, 10)) throw createError({ statusCode: 429, statusMessage: '訂正照合の頻度上限です（10/min）。時間をおいて再度お試しください' })

  const store = await selectStore()
  const row = findEvent(await readCatalog(store), tenant, code)
  if (!row) throw createError({ statusCode: 404, statusMessage: 'フォームが見つかりません' })

  const form = await readForm(store, row.spreadsheet_id)
  // クローズ済み（status=closed または締切超過）なら訂正期間内か。受付中（open）は常に訂正可
  const closed = row.status === 'closed' || deadlinePassed(form.meta.deadline)
  if (closed && !correctionWindowOpen(form.meta, true)) {
    throw createError({ statusCode: 403, statusMessage: '訂正の受付期間が終わりました。運営者にお問い合わせください' })
  }

  const no = parseReceptionCode(tenant, code, String(body?.reception_code ?? ''), form.meta.receptionPrefix)
  if (no === null) throw createError({ statusCode: 400, statusMessage: '受付コードが正しくありません。8桁の数字（4桁ずつ区切り可。例: 3001-2345）をご確認ください' })

  // 申込行を探す（submission タブ 1列目 = 申込番号）
  const subHeader = submissionHeader(form.items)
  const tab = await store.readTab(row.spreadsheet_id, 'submission')
  const idx = tab.findIndex((r) => String(r[0]).trim() === String(no))
  if (idx < 0) throw createError({ statusCode: 400, statusMessage: 'この受付コードの申込記録がありません' })
  const cells: Record<string, unknown> = {}
  subHeader.forEach((h, j) => { cells[h] = tab[idx][j] ?? '' })

  // 事前入力 payload: 項目 key → 保存列の値。checkbox/multiopts は 'a, b' 連結なので配列へ戻す
  const payload: Record<string, unknown> = {}
  for (const it of form.items) {
    if (it.enabled === false || it.type === 'section' || it.scope !== 'submission') continue
    const col = it.column || it.key
    const raw = cells[col]
    if (raw === undefined || raw === null) continue
    const s = Array.isArray(raw) ? raw.join(', ') : String(raw)
    payload[it.key] = it.type === 'checkbox' || it.type === 'multiopts' ? (s ? s.split(', ') : []) : s
  }

  // 繰り返し行: その番号の保存行而行オブジェクト（ブロック＋項目 key）へ戻す
  const repHeader = repeatHeader(form.items)
  const repTab = await store.readTab(row.spreadsheet_id, 'repeats')
  const repeats: Record<string, unknown>[] = []
  for (const r of repTab.slice(1)) {
    if (String(r[0]).trim() !== String(no)) continue
    const obj: Record<string, unknown> = { block: String(r[repHeader.indexOf('ブロック')] ?? '') }
    for (const it of form.items) {
      if (it.enabled === false || it.type === 'section' || it.scope !== 'repeat') continue
      obj[it.key] = r[repHeader.indexOf(it.column || it.key)] ?? ''
    }
    repeats.push(obj)
  }

  // 公開フォーム（open 応答）と同じ形＋事前入力。ページはこれを描画して訂正を再提出する
  return {
    title: form.meta.title,
    description: form.meta.description,
    status: closed ? 'closed' : 'open',
    deadline: form.meta.deadline,
    thankyou_text: form.meta.thankyouText,
    max_repeat_rows: form.meta.maxRepeatRows,
    send_mail: form.meta.sendMail,
    mail_from: form.meta.mailFrom,
    mail_kind: form.meta.mailKind,
    invite_text: form.meta.inviteText,
    frame_ifs: form.meta.frameIfs,
    frame_parents: form.meta.frameParents,
    layout: form.layout,
    options: form.options,
    payload,
    repeats,
    existing_no: no,
  }
})