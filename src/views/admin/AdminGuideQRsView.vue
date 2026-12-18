<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { PREVIEW } from '../../api/client'
import { guideQRApi, maxGuideQRBytes, maxGuideQRNameChars, type GuideQR } from '../../api/guideQr'
import { useToast } from '../../composables/useToast'
import { copyText } from '../../utils/clipboard'
import BaseIcon from '../../components/ui/BaseIcon.vue'
import BaseModal from '../../components/ui/BaseModal.vue'
import EmptyState from '../../components/ui/EmptyState.vue'
import GuideQRImage from '../../components/ui/GuideQRImage.vue'
import PageHeader from '../../components/ui/PageHeader.vue'

const { success, error: toastError } = useToast()
const items = ref<GuideQR[]>([])
const sharePath = ref('')
const shareUrl = computed(() => sharePath.value ? new URL(sharePath.value, window.location.origin).href : '')
const shareDisplay = computed(() => import.meta.env.DEV ? sharePath.value : shareUrl.value)
const loading = ref(false)
const loadError = ref('')
const uploadOpen = ref(false)
const preview = ref<GuideQR | null>(null)
const deleting = ref<GuideQR | null>(null)
const busy = ref(false)
const renaming = ref<GuideQR | null>(null)
const renameName = ref('')
const renameError = ref('')
const file = ref<File | null>(null)
const formError = ref('')
const deleteError = ref('')
const active = computed(() => items.value.filter((item) => item.enabled && !item.deleting).length)
const message = (err: unknown, fallback: string) => err instanceof Error ? err.message : fallback

async function load() {
  loading.value = true
  loadError.value = ''
  try {
    const result = await guideQRApi.list()
    items.value = result.items
    sharePath.value = result.sharePath
  } catch (err) {
    loadError.value = message(err, '列表加载失败')
  } finally {
    loading.value = false
  }
}
onMounted(load)

async function copyShare() {
  if (!shareUrl.value) return
  try {
    await copyText(shareUrl.value)
    success('已复制分享链接')
  } catch {
    toastError('复制失败，请打开分享页后从浏览器地址栏复制')
  }
}

function openUpload() {
  file.value = null
  formError.value = ''
  uploadOpen.value = true
}

function chooseFile(event: Event) {
  const input = event.target as HTMLInputElement
  const selected = input.files?.[0]
  file.value = null
  formError.value = ''
  if (!selected) return
  if (!/\.(png|jpe?g)$/i.test(selected.name) || selected.size === 0 || selected.size > maxGuideQRBytes) {
    formError.value = '请选择不超过 5 MiB 的 PNG 或 JPG 图片'
    input.value = ''
    return
  }
  file.value = selected
}

async function upload() {
  if (busy.value) return
  if (!file.value) {
    formError.value = '请选择一张二维码图片'
    return
  }
  busy.value = true
  formError.value = ''
  try {
    const item = await guideQRApi.upload(file.value)
    items.value = [item, ...items.value]
    uploadOpen.value = false
    success('二维码已上传并启用')
  } catch (err) {
    formError.value = message(err, '上传失败，请重试')
  } finally {
    busy.value = false
  }
}

function openRename(item: GuideQR) {
  renameName.value = item.name
  renameError.value = ''
  renaming.value = item
}

async function rename() {
  const item = renaming.value
  if (busy.value || !item) return
  const name = renameName.value.trim()
  if (!name || Array.from(name).length > maxGuideQRNameChars) {
    renameError.value = `图片名称须为 1–${maxGuideQRNameChars} 个字符`
    return
  }
  if (name === item.name) {
    renaming.value = null
    return
  }
  busy.value = true
  renameError.value = ''
  try {
    await guideQRApi.rename(item.id, name)
    item.name = name
    renaming.value = null
    success('图片已改名')
  } catch (err) {
    renameError.value = message(err, '改名失败，请重试')
  } finally {
    busy.value = false
  }
}

async function toggle(item: GuideQR) {
  if (busy.value || item.deleting) return
  busy.value = true
  const enabled = !item.enabled
  try {
    await guideQRApi.setEnabled(item.id, enabled)
    item.enabled = enabled
    success(enabled ? '二维码已启用' : '二维码已停用')
  } catch (err) {
    toastError(message(err, '状态更新失败'))
    await load()
  } finally {
    busy.value = false
  }
}

function confirmDelete(item: GuideQR) {
  deleteError.value = ''
  deleting.value = item
}

async function remove() {
  if (busy.value || !deleting.value) return
  const id = deleting.value.id
  busy.value = true
  deleteError.value = ''
  try {
    await guideQRApi.remove(id)
    items.value = items.value.filter((item) => item.id !== id)
    deleting.value = null
    success('二维码已删除')
  } catch (err) {
    deleteError.value = message(err, '删除失败，请重试')
    await load()
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <PageHeader>
    <template #actions>
      <button type="button" class="btn-primary" :disabled="loading || busy || !!loadError" @click="openUpload">
        <BaseIcon name="upload" :size="16" />上传二维码
      </button>
    </template>
  </PageHeader>

  <section class="guide-share-card mb-6" aria-labelledby="guide-share-heading">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <span class="guide-share-icon" aria-hidden="true"><BaseIcon name="qr" :size="22" /></span>
      <span class="guide-share-status"><span aria-hidden="true" />{{ active }} 张已启用</span>
    </div>
    <h2 id="guide-share-heading" class="mt-3.5 text-xl font-semibold text-neutral-900">固定分享链接</h2>
    <p class="mt-1 text-sm leading-relaxed text-neutral-600">访客打开链接会随机看到一张已启用的二维码。增删或停用二维码，链接都不变。</p>
    <div v-if="sharePath" class="mt-4 flex flex-wrap items-center gap-2">
      <input :value="shareDisplay" readonly aria-label="分享链接" class="input guide-share-url" @focus="($event.target as HTMLInputElement).select()" />
      <button type="button" class="btn-secondary" @click="copyShare"><BaseIcon name="copy" :size="16" />复制链接</button>
      <a :href="sharePath" target="_blank" rel="noopener noreferrer" class="btn-secondary"><BaseIcon name="external" :size="16" />打开分享页</a>
    </div>
    <p v-else-if="PREVIEW" class="mt-3 text-caption text-neutral-500">演示模式不生成公开链接。</p>
  </section>

  <div class="mb-3 flex flex-wrap items-baseline justify-between gap-2">
    <h2 class="font-semibold text-neutral-900">二维码列表</h2>
    <span v-if="!loading && !loadError" class="text-caption text-neutral-500">共 {{ items.length }} 张</span>
  </div>
  <div class="table-wrap">
    <div v-if="loading && !items.length" role="status" class="p-8 text-center text-neutral-500">正在加载二维码…</div>
    <EmptyState v-else-if="loadError" title="二维码列表加载失败" :description="loadError">
      <template #action><button type="button" class="btn-secondary" @click="load">重新加载</button></template>
    </EmptyState>
    <EmptyState v-else-if="!items.length" icon="qr" title="还没有导购二维码" description="上传现有的企微二维码原图即可启用分发。">
      <template #action><button type="button" class="btn-primary" :disabled="busy" @click="openUpload">上传二维码</button></template>
    </EmptyState>
    <table v-else class="data-table">
      <thead><tr><th>二维码</th><th>图片名称</th><th>状态</th><th>上传时间</th><th>操作</th></tr></thead>
      <tbody>
        <tr v-for="item in items" :key="item.id">
          <td>
            <button v-if="!item.deleting" type="button" class="rounded-md border border-neutral-200" :aria-label="`预览 ${item.name} 的二维码`" @click="preview = item">
              <GuideQRImage :id="item.id" :alt="`${item.name} 的二维码`" lazy class="h-14 w-14 rounded-md" />
            </button>
            <span v-else class="text-neutral-400">—</span>
          </td>
          <td class="max-w-xs break-words font-medium">{{ item.name }}</td>
          <td><span class="whitespace-nowrap rounded-full px-2.5 py-1 text-caption" :class="item.deleting ? 'bg-amber-50 text-amber-800' : item.enabled ? 'bg-emerald-50 text-emerald-800' : 'bg-neutral-100 text-neutral-600'">{{ item.deleting ? '待删除' : item.enabled ? '已启用' : '已停用' }}</span></td>
          <td class="whitespace-nowrap text-neutral-500">{{ item.createdAt }}</td>
          <td>
            <div class="flex items-center gap-2 whitespace-nowrap">
              <button v-if="!item.deleting" type="button" class="btn-row" :disabled="busy" @click="openRename(item)">改名</button>
              <button v-if="!item.deleting" type="button" class="btn-row" :disabled="busy" @click="toggle(item)">{{ item.enabled ? '停用' : '启用' }}</button>
              <button type="button" class="btn-row is-danger" :disabled="busy" @click="confirmDelete(item)">{{ item.deleting ? '重试删除' : '删除' }}</button>
            </div>
          </td>
        </tr>
      </tbody>
    </table>
  </div>

  <BaseModal :open="uploadOpen" title="上传导购二维码" :close-on-backdrop="!busy" @close="!busy && (uploadOpen = false)">
    <form id="guide-qr-upload" class="space-y-4" @submit.prevent="upload">
      <label class="block">
        <span class="label">二维码原图</span>
        <input type="file" accept=".png,.jpg,.jpeg,image/png,image/jpeg" required class="mt-1 block w-full text-caption" :disabled="busy" @change="chooseFile" />
        <span class="mt-2 block text-caption text-neutral-500">支持 PNG、JPG，单张不超过 5 MiB。上传后以文件名显示并自动启用，可在列表中改名。</span>
      </label>
      <p v-if="formError" role="alert" class="text-caption text-red-700">{{ formError }}</p>
    </form>
    <template #footer>
      <button type="button" class="btn-secondary" :disabled="busy" @click="uploadOpen = false">取消</button>
      <button type="submit" form="guide-qr-upload" class="btn-primary" :disabled="busy">{{ busy ? '正在上传…' : '上传并启用' }}</button>
    </template>
  </BaseModal>

  <BaseModal :open="!!renaming" title="修改图片名称" :close-on-backdrop="!busy" @close="!busy && (renaming = null)">
    <form id="guide-qr-rename" class="space-y-4" @submit.prevent="rename">
      <label class="block">
        <span class="label">图片名称</span>
        <input v-model="renameName" type="text" required class="input mt-1 w-full" :disabled="busy" />
      </label>
      <p class="text-caption text-neutral-500">只修改后台显示的名称，不影响二维码或分享链接。</p>
      <p v-if="renameError" role="alert" class="text-caption text-red-700">{{ renameError }}</p>
    </form>
    <template #footer>
      <button type="button" class="btn-secondary" :disabled="busy" @click="renaming = null">取消</button>
      <button type="submit" form="guide-qr-rename" class="btn-primary" :disabled="busy">{{ busy ? '正在保存…' : '保存' }}</button>
    </template>
  </BaseModal>

  <BaseModal :open="!!preview" title="导购二维码预览" @close="preview = null">
    <GuideQRImage v-if="preview" :key="preview.id" :id="preview.id" :alt="`${preview.name} 的二维码`" class="mx-auto h-[min(60vw,340px)] w-full" />
    <p v-if="preview" class="mt-3 text-center text-neutral-600">{{ preview.name }}</p>
  </BaseModal>

  <BaseModal :open="!!deleting" title="删除导购二维码" :close-on-backdrop="!busy" @close="!busy && (deleting = null)">
    <p class="break-words">删除「{{ deleting?.name }}」会将它从分享页下架，并删除 OSS 中的图片，不能恢复。若只是临时下架，请用停用。</p>
    <p v-if="deleteError" role="alert" class="mt-3 text-caption text-red-700">{{ deleteError }}</p>
    <template #footer>
      <button type="button" class="btn-secondary" :disabled="busy" @click="deleting = null">取消</button>
      <button type="button" class="btn-danger" :disabled="busy" @click="remove">{{ busy ? '正在删除…' : '确认删除' }}</button>
    </template>
  </BaseModal>
</template>


<style scoped>
.guide-share-card {
  padding: clamp(1rem, 3vw, 1.5rem);
  border: 1px solid #d9e9e2;
  border-radius: 1rem;
  background: linear-gradient(120deg, #eef8f4 0%, #ffffff 75%);
}
.guide-share-icon {
  display: grid;
  width: 2.75rem;
  height: 2.75rem;
  place-items: center;
  border: 1px solid #cce4db;
  border-radius: .8rem;
  background: #e4f4ed;
  color: #11624f;
}
.guide-share-status {
  display: inline-flex;
  align-items: center;
  gap: .45rem;
  padding: .32rem .7rem;
  border: 1px solid #d9e9e2;
  border-radius: 999px;
  background: #fff;
  color: #225a4b;
  font-size: .8125rem;
  font-weight: 600;
}
.guide-share-status span { width: .45rem; height: .45rem; border-radius: 50%; background: #27816b; }
.guide-share-url {
  flex: 1 1 17.5rem;
  max-width: 25rem;
  min-width: 0;
  color: #18342d;
}
@media (max-width: 640px) {
  .guide-share-url { flex-basis: 100%; max-width: none; }
}
</style>
