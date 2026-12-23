<script setup lang="ts">
import type { TenantInfo } from '~/composables/useTenant'

const supabase = useSupabaseClient()
const cfg = useRuntimeConfig().public
const tenants = ref<TenantInfo[]>([])
const loading = ref(true)

onMounted(async () => {
  if (cfg.fixtures) {
    tenants.value = [{ tenant_id: 'fixture-devpt', slug: 'devpt', name: 'dev テナント', brand_name: 'dev テナント', brand_icon_url: '' }]
    loading.value = false
    return
  }
  const { data } = await supabase
    .from('tenant_users')
    .select('tenant_id, tenants!inner(slug, name, brand_name, brand_icon_url)')
  tenants.value = (data ?? []).map((r) => {
    const t = r.tenants as { slug: string; name: string; brand_name: string | null; brand_icon_url: string | null }
    return { tenant_id: r.tenant_id, slug: t.slug, name: t.name, brand_name: t.brand_name ?? t.name, brand_icon_url: t.brand_icon_url ?? '' }
  })
  loading.value = false
})
</script>

<template>
  <div>
    <h1 class="mb-3 text-xl font-semibold">テナント選択</h1>
    <p v-if="loading" class="text-sm text-gray-500">読み込み中…</p>
    <ul v-else class="space-y-2">
      <li v-for="t in tenants" :key="t.tenant_id">
        <NuxtLink :to="`/t/${t.slug}/`" class="flex items-center gap-2 rounded border border-gray-200 bg-white px-3 py-2 hover:border-indigo-500">
          <img v-if="t.brand_icon_url" :src="t.brand_icon_url" alt="" class="h-6 w-6 rounded">
          <span class="font-medium">{{ t.brand_name }}</span>
          <span class="text-xs text-gray-400">{{ t.slug }}</span>
        </NuxtLink>
      </li>
      <li v-if="!tenants.length" class="text-sm text-gray-500">所属テナントがありません。</li>
    </ul>
  </div>
</template>
