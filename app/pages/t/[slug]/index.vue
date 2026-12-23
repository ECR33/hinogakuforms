<script setup lang="ts">
// フォーム一覧（テナント会員用）。C の /api/forms（カタログ）に接続済み。作成すると編集画面へ遷移する。
// 削除はソフト削除（カタログ行だけを消す。帳簿シートと回答データは残る）— 2段階確認で押す。
import { randomEventCode } from '#shared/catalog'

const route = useRoute()
const tenant = useCurrentTenant()
const slug = String(route.params.slug ?? '')
const { data, refresh } = await useFetch('/api/forms', { query: { tenant: slug } })

const newCode = ref('')
const newTitle = ref('')
const newSheet = ref('')
const creating = ref(false)
const createError = ref('')

async function createForm() {
  creating.value = true
  createError.value = ''
  const res = await fetch('/api/forms', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ tenant: slug, code: newCode.value.trim(), title: newTitle.value.trim(), spreadsheet_id: newSheet.value.trim() }),
  })
  const json = await res.json()
  creating.value = false
  if (!res.ok) {
    createError.value = json?.statusMessage ?? '作成失敗'
    return
  }
  newCode.value = ''
  newTitle.value = ''
  newSheet.value = ''
  // 初期値は最小限（meta とシートヘッダーだけ）なので、作成直後に編集画面で項目を積む
  await navigateTo(`/t/${slug}/build/${json.code}`)
}

// 複製: 既存フォームと同じ項目構成の新フォームを作る（status=draft・deadline 空で始まる。回答データはコピーしない）。
// 新帳簿シートは作成と同じく手動作成 + グループ共有が必要。title 省略なら元の名前を使う。
const pendingDuplicate = ref('')
const dupCode = ref('')
const dupTitle = ref('')
const dupSheet = ref('')
const dupBusy = ref(false)
const dupError = ref('')

function askDuplicate(code: string) {
  pendingDuplicate.value = code
  dupCode.value = ''
  dupTitle.value = ''
  dupSheet.value = ''
  dupError.value = ''
}
function cancelDuplicate() {
  pendingDuplicate.value = ''
}
async function confirmDuplicate(sourceCode: string) {
  dupBusy.value = true
  dupError.value = ''
  const res = await fetch('/api/forms-duplicate', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      tenant: slug,
      source_code: sourceCode,
      code: dupCode.value.trim(),
      title: dupTitle.value.trim(),
      spreadsheet_id: dupSheet.value.trim(),
    }),
  })
  const json = await res.json()
  dupBusy.value = false
  if (!res.ok) {
    dupError.value = json?.statusMessage ?? '複製失敗'
    return
  }
  pendingDuplicate.value = ''
  // 草稿で始まるので、複製直後に編集画面でタイトル・締切・年によって変わる文言などを仕上げる
  await navigateTo(`/t/${slug}/build/${json.code}`)
}

// 回答リンクのコピー: 公開入力画面の URL を行単位でクリップボードへ（編集画面の copyFormUrl と同じ方式）。
// useRequestURL で SSR/クライアントとも同一 origin に揃え、ハイドレーション不一致を避ける。
// 押した行だけ 2 秒間「コピーしました」中表示し、その後「回答リンクをコピー」へ戻る。
const { origin: urlOrigin } = useRequestURL()
const copiedCode = ref('')
async function copyAnswerUrl(code: string) {
  try {
    await navigator.clipboard.writeText(`${urlOrigin}/t/${slug}/f/${code}`)
    copiedCode.value = code
    setTimeout(() => { copiedCode.value = '' }, 2000)
  } catch {
    // クリップボード不可の環境（非 secure context 等）では何もしない（編集画面と同じ扱い）
  }
}

const pendingDelete = ref('')
const deleteBusy = ref(false)
const deleteInfo = ref('')

function askDelete(code: string) {
  pendingDelete.value = code
  deleteInfo.value = ''
}
function cancelDelete() {
  pendingDelete.value = ''
}
async function confirmDelete(e: { code: string; title: string }) {
  deleteBusy.value = true
  const res = await fetch(`/api/forms?tenant=${slug}&code=${e.code}`, { method: 'DELETE' })
  const json = await res.json()
  deleteBusy.value = false
  pendingDelete.value = ''
  if (!res.ok) {
    deleteInfo.value = json?.statusMessage ?? '削除失敗'
    return
  }
  await refresh()
  deleteInfo.value = `${e.title} を削除しました（一覧・記入画面から消えました。帳簿シートと回答データは残っています${json.sheet_url ? ' → シートで確認できます' : ''}）`
}
</script>

<template>
  <div>
    <h1 class="mb-2 text-xl font-semibold">{{ tenant?.brand_name }} のフォーム</h1>
    <p v-if="deleteInfo" class="mb-2 rounded border border-gray-200 bg-gray-100 px-3 py-2 text-xs text-gray-700">{{ deleteInfo }}</p>

    <ul v-if="data?.events.length" class="space-y-2">
      <li v-for="e in data.events" :key="e.code" class="rounded border border-gray-200 bg-white px-3 py-2">
        <!-- タイトル行とボタン行を分ける。フォーム名が長くてもタイトルは自分の行内で折り返すだけで、
             ボタン行（右揃え）は名前長さに関係なく全行で同じ位置・間隔に保たれる -->
        <div class="flex items-start gap-3">
          <NuxtLink :to="e.url" class="font-medium hover:text-indigo-600 min-w-0">{{ e.title }}</NuxtLink>
          <span class="mt-0.5 shrink-0 text-xs text-gray-500">{{ e.code }}</span>
          <span class="mt-0.5 shrink-0 rounded bg-gray-100 px-2 py-0.5 text-xs text-gray-600">{{ e.status }}</span>
        </div>
        <div class="mt-1.5 flex flex-wrap items-center justify-end gap-2">
          <NuxtLink :to="`/t/${slug}/build/${e.code}`" class="btn">編集</NuxtLink>
          <button class="btn" @click="copyAnswerUrl(e.code)" title="公開入力画面の URL（回答リンク）をコピーします">{{ copiedCode === e.code ? 'コピーしました' : '回答リンクをコピー' }}</button>
          <a v-if="e.sheet_url" :href="e.sheet_url" target="_blank" class="btn">シート</a>
          <button class="btn" @click="askDuplicate(e.code)">複製</button>
          <button v-if="pendingDelete !== e.code" class="tool-btn-danger" @click="askDelete(e.code)">削除</button>
        </div>
        <div v-if="pendingDuplicate === e.code" class="mt-2 rounded border border-gray-200 bg-gray-50 p-2 text-xs">
          <p class="mb-1 text-gray-600">
            このフォームと同じ項目構成の新規フォームを作成します。新フォームは<strong>草稿</strong>で始まり<strong>締切は空</strong>になります（回答データはコピーされません）。
            帳簿スプレッドシートは<strong>手動作成</strong>のうえ、サービスアカウントが所属する Google グループに<strong>編集者</strong>として共有してください（下の「フォーム作成」と同じ手順）。
          </p>
          <div class="flex flex-wrap items-center gap-2">
            <ClearInput class="w-40" v-model="dupCode" placeholder="新 code (例: sports2026)" />
            <ClearInput class="w-40" v-model="dupTitle" placeholder="名前 (空なら元の名前)" />
            <ClearInput class="flex-1" v-model="dupSheet" placeholder="スプレッドシートの URL または ID" />
            <button class="btn-primary" :disabled="dupBusy || !dupCode || !dupSheet" @click="confirmDuplicate(e.code)">複製</button>
            <button class="btn" @click="cancelDuplicate">中止</button>
          </div>
          <p v-if="dupError" class="mt-1 text-xs text-red-600">{{ dupError }}</p>
        </div>
        <div v-if="pendingDelete === e.code" class="mt-2 flex flex-wrap items-center gap-2 border-t border-gray-200 pt-2 text-xs">
          <span class="text-gray-600">{{ e.status === 'open' ? '公開中のフォームです — 削除すると記入画面は利用できなくなります。' : '' }}カタログ行を削除します（帳簿シート・回答データは残ります）。</span>
          <button class="tool-btn-danger" :disabled="deleteBusy" @click="confirmDelete(e)">はい、削除</button>
          <button class="btn" @click="cancelDelete">戻る</button>
        </div>
      </li>
    </ul>
    <p v-else class="text-sm text-gray-500">フォームがありません。下から作成できます。</p>

    <div class="mt-5 rounded border border-gray-200 bg-white p-3">
      <h2 class="mb-2 text-sm font-semibold">フォーム作成</h2>
      <p class="mb-2 text-xs text-gray-500">
        帳簿スプレッドシートは<strong>手動で作成</strong>してください（システム側では作れません）。
        作成後、サービスアカウントが所属する Google グループに<strong>編集者</strong>として共有し、その URL または ID を下に入力します。
        タブ（meta / form / options / submission / repeats）と初期行はシステムが自動で追加します。
      </p>
      <div class="flex flex-wrap items-center gap-2">
        <ClearInput class="w-40" v-model="newCode" placeholder="code (例: summer)" />
        <!-- 推測しにくい code をその場で生成（回答リンクを「知人だけ」に配布したい場合用）。後から編集画面で変更もできる -->
        <button class="btn" @click="newCode = randomEventCode()" title="推測しにくいランダムな code を生成">ランダム生成</button>
        <ClearInput class="w-40" v-model="newTitle" placeholder="フォーム名" />
        <ClearInput class="flex-1" v-model="newSheet" placeholder="スプレッドシートの URL または ID" />
        <button class="btn-primary" :disabled="creating || !newCode || !newTitle || !newSheet" @click="createForm">作成</button>
      </div>
      <p class="mt-2 text-xs text-gray-500">code は「ランダム生成」で推測しにくい文字列にできます（リンクを知っている人だけが回答できる形に）。締切後の再オープン時などは、編集画面の「code を変更」で後から切り替えられます。</p>
      <p class="mt-1 text-xs text-gray-500">作成すると編集画面が開きます（初期値は最小限 — 見出し・説明カードや入力項目は編集画面で追加します）。</p>
      <p v-if="createError" class="mt-2 text-xs text-red-600">{{ createError }}</p>
    </div>
  </div>
</template>
