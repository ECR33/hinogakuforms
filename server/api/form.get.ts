// 公開フォーム定義（認証不要）。catalog の tenant_slug と照合、不一致なら404。
// status=open: 定義一式。status=closed（または締切超過で自動クローズ）: 受付終了の案内＋訂正受付可否。draft は 404 のまま。
import { findEvent, EVENT_CODE_PATTERN, TENANT_SLUG_PATTERN } from '#shared/catalog'
import { correctionWindowOpen, deadlinePassed, DEFAULT_CLOSED_TEXT } from '#shared/schema'
import { updateCatalogRow } from '../utils/catalog'
import { readCatalog } from '../utils/catalog'
import { readForm } from '../utils/formRead'
import { rateLimit } from '../utils/rateLimit'
import { selectStore } from '../utils/sheetStore'

export default defineEventHandler(async (event) => {
  const q = getQuery(event)
  const tenant = String(q.tenant ?? '')
  const code = String(q.code ?? '')
  if (!TENANT_SLUG_PATTERN.test(tenant) || !EVENT_CODE_PATTERN.test(code)) {
    throw createError({ statusCode: 404, statusMessage: 'フォームが見つかりません' })
  }

  // 総当たり対策: IP×テナントのレート制限（submit/correction と同じスライディングウィンドウ）。
  // code を全探索して公開フォームを列挙する慢性的なアクセスを遅くする（閲覧 1回 = 1リクエストなので
  // 20/min なら通常利用には支障がない）。Sheets 読み込みより前で切る。
  const ip = getRequestIP(event, { xForwardedFor: true }) ?? 'unknown'
  if (!rateLimit(`form|${tenant}|${ip}`, 20)) throw createError({ statusCode: 429, statusMessage: '参照の頻度上限です（20/min）。時間をおいて再度お試しください' })

  const store = await selectStore()
  // カタログは 60s TTL キャッシュ。'closed' のときも古い可能性あり（運営者がビルダー保存で
  // 直前に open へ戻した等）。fresh な読み直しで確認し、fresh が 'open' なら公開判定を継続する。
  let row = findEvent(await readCatalog(store), tenant, code)
  if (row?.status === 'closed') {
    const fresh = findEvent(await readCatalog(store, true), tenant, code)
    if (fresh) row = fresh
  }
  if (!row) throw createError({ statusCode: 404, statusMessage: 'フォームが見つかりません' })

  // 締切（meta.deadline が YYYY-MM-DD / YYYY-MM-DD HH:mm で読める）を過ぎたら自動クローズ。
  // カタログへの同期は best-effort（失敗しても応答は壊さない。次回訪問でも同じ判定になる）
  let form = await readForm(store, row.spreadsheet_id)
  let autoClosed = false
  if (row.status === 'open' && deadlinePassed(form.meta.deadline)) {
    // キャッシュされた締切が古い可能性あり（運営者が直前に未来へ変更した等）。fresh で読み直して確認。
    // fresh が未来ならそのまま公開で返す（直前に直したフォームを再クローズしない）。
    // fresh 読み直しは当 isolate のキャッシュも更新する。
    const fresh = await readForm(store, row.spreadsheet_id, true)
    if (deadlinePassed(fresh.meta.deadline)) {
      autoClosed = true
      form = fresh
      try {
        await updateCatalogRow(store, tenant, code, 'closed', 'auto-deadline')
      } catch {
        // カタログ書込み失敗は無視（公開応答は締切案内で継続）
      }
    } else {
      form = fresh
    }
  }

  // 締切後（closed または自動クローズ済み）: 訪問者には受付終了の案内だけ見せる（項目構成・選択肢は公開しない）。
  // 訂正受付期間（meta.correction_days）が開いていれば correction_open=true — 受付コード入力で訂正できる
  if (row.status === 'closed' || autoClosed) {
    return {
      status: 'closed',
      title: form.meta.title,
      description: form.meta.description,
      deadline: form.meta.deadline,
      // 運営者が文言を空にした（または旧シートで key 未設定）なら既定文言を出す
      closed_text: form.meta.closedText.trim() || DEFAULT_CLOSED_TEXT,
      correction_open: correctionWindowOpen(form.meta, true),
      // ブランド（テナント名＋アイコン）: 公開回答ページのヘッダー表示用（meta にスナップショット済み）
      brand_name: form.meta.brandName ?? '',
      brand_icon_url: form.meta.brandIconUrl ?? '',
    }
  }
  if (row.status !== 'open') throw createError({ statusCode: 404, statusMessage: 'このフォームは公開されていません' })

  return {
    title: form.meta.title,
    description: form.meta.description,
    status: form.meta.status,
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
    // ブランド（テナント名＋アイコン）: 公開回答ページのヘッダー表示用（meta にスナップショット済み）
    brand_name: form.meta.brandName ?? '',
    brand_icon_url: form.meta.brandIconUrl ?? '',
  }
})