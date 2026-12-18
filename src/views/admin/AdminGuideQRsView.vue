<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { PREVIEW } from '../../api/client'
import { guideQRApi, maxGuideQRBytes, maxGuideQRNameChars, type GuideQR } from '../../api/guideQr'
import { useToast } from '../../composables/useToast'
import { copyText } from '../../utils/clipboard'
import { formatBytes } from '../../utils/format'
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
const files = ref<File[]>([])
const fileInput = ref<HTMLInputElement | null>(null)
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
  files.value = []
  formError.value = ''
  if (fileInput.value) fileInput.value.value = ''
  uploadOpen.value = true
}

function pickFile() {
  if (busy.value) return
  fileInput.value?.click()
}

function chooseFile(event: Event) {
  const input = event.target as HTMLInputElement
  const selected = [...(input.files ?? [])]
  input.value = ''
  formError.value = ''
  if (selected.length === 0) return
  const valid: File[] = []
  let invalid = 0
  for (const item of selected) {
    if (!/\.(png|jpe?g)$/i.test(item.name) || item.size === 0 || item.size > maxGuideQRBytes) {
      invalid += 1
      continue
    }
    valid.push(item)
  }
  if (invalid > 0) formError.value = `已忽略 ${invalid} 个不符合要求的文件（仅支持不超过 5 MiB 的 PNG / JPG）`
  if (valid.length > 0) files.value = [...files.value, ...valid]
}

function removeFile(index: number) {
  if (busy.value) return
  files.value.splice(index, 1)
}

async function upload() {
  if (busy.value) return
  if (files.value.length === 0) {
    formError.value = '请选择二维码图片'
    return
  }
  busy.value = true
  const failed: File[] = []
  let done = 0
  for (const item of files.value) {
    try {
      const uploaded = await guideQRApi.upload(item)
      items.value = [uploaded, ...items.value]
      done += 1
    } catch {
      failed.push(item)
    }
  }
  busy.value = false
  if (failed.length === 0) {
    uploadOpen.value = false
    success(`已上传并启用 ${done} 张二维码`)
    return
  }
  // 失败的留在清单里，可删除后重试
  files.value = failed
  formError.value = `${failed.length} 张上传失败，其余 ${done} 张已启用；可移除失败项后重新上传`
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
  <div class="animate-fade-up">
    <PageHeader title="导购二维码分发" subtitle="管理分享页随机展示的导购二维码">
      <template #actions>
        <button type="button" class="btn btn-primary btn-sm" :disabled="loading || busy || !!loadError" @click="openUpload">
          <BaseIcon name="upload" :size="16" />
          上传二维码
        </button>
      </template>
    </PageHeader>

    <section class="card p-5 mb-5" aria-labelledby="guide-share-heading">
      <div class="flex flex-wrap items-start justify-between gap-3">
        <div class="flex min-w-0 items-start gap-3">
          <span class="flex h-10 w-10 shrink-0 items-center justify-center rounded-control bg-brand-50 text-brand-600" aria-hidden="true">
            <BaseIcon name="qr" :size="20" />
          </span>
          <div class="min-w-0">
            <h2 id="guide-share-heading" class="section-title">固定分享链接</h2>
            <p class="mt-1 text-caption text-neutral-500">
              访客打开链接会随机看到一张已启用的二维码。增删或停用二维码，链接都不变。
            </p>
          </div>
        </div>
        <span class="badge" :class="active > 0 ? 'badge-success' : 'badge-neutral'">{{ active }} 张已启用</span>
      </div>
      <div v-if="sharePath" class="mt-4 flex flex-wrap items-center gap-2">
        <input
          :value="shareDisplay"
          readonly
          aria-label="分享链接"
          class="input min-w-0 flex-1 sm:max-w-[420px]"
          @focus="($event.target as HTMLInputElement).select()"
        />
        <button type="button" class="btn btn-secondary btn-sm" @click="copyShare">
          <BaseIcon name="copy" :size="14" />
          复制链接
        </button>
        <a :href="sharePath" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm">
          <BaseIcon name="external" :size="14" />
          打开分享页
        </a>
      </div>
      <p v-else-if="PREVIEW" class="mt-3 text-caption text-neutral-500">演示模式不生成公开链接。</p>
    </section>

    <div class="mb-3 flex items-baseline justify-between gap-2">
      <h2 class="section-title">二维码列表</h2>
      <span v-if="!loading && !loadError" class="text-caption text-neutral-500">共 {{ items.length }} 张</span>
    </div>

    <div v-if="loading && !items.length" class="card p-4 space-y-3" role="status">
      <div v-for="index in 4" :key="index" class="flex items-center gap-4">
        <div class="skeleton h-12 w-12 rounded-control" />
        <div class="skeleton h-3 flex-1" />
        <div class="skeleton h-3 w-20" />
        <div class="skeleton h-3 w-32" />
      </div>
    </div>

    <div v-else-if="loadError" class="card">
      <EmptyState icon="alert" title="二维码列表加载失败" :description="loadError">
        <template #action>
          <button type="button" class="btn btn-primary" @click="load">重新加载</button>
        </template>
      </EmptyState>
    </div>

    <div v-else-if="!items.length" class="card">
      <EmptyState icon="qr" title="还没有导购二维码" description="上传现有的企微二维码原图即可启用分发。">
        <template #action>
          <button type="button" class="btn btn-primary" :disabled="busy" @click="openUpload">上传二维码</button>
        </template>
      </EmptyState>
    </div>

    <div v-else class="table-wrap">
      <table class="data-table">
        <thead>
          <tr>
            <th class="w-24">二维码</th>
            <th>图片名称</th>
            <th class="w-28">状态</th>
            <th class="w-44">上传时间</th>
            <th class="w-44">操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="item in items" :key="item.id">
            <td>
              <button
                v-if="!item.deleting"
                type="button"
                class="rounded-control border border-neutral-200 bg-neutral-0 p-0.5 transition-colors hover:border-brand-300"
                :aria-label="`预览 ${item.name} 的二维码`"
                @click="preview = item"
              >
                <GuideQRImage :id="item.id" :alt="`${item.name} 的二维码`" lazy class="h-12 w-12 rounded-control" />
              </button>
              <span v-else class="text-caption text-neutral-400">—</span>
            </td>
            <td>
              <p class="text-body font-medium text-neutral-900 truncate max-w-[360px]">{{ item.name }}</p>
            </td>
            <td>
              <span
                class="badge"
                :class="item.deleting ? 'badge-warning' : item.enabled ? 'badge-success' : 'badge-neutral'"
              >
                {{ item.deleting ? '待删除' : item.enabled ? '已启用' : '已停用' }}
              </span>
            </td>
            <td class="text-caption whitespace-nowrap">{{ item.createdAt }}</td>
            <td>
              <div class="flex items-center gap-1">
                <button v-if="!item.deleting" type="button" class="btn-row" :disabled="busy" @click="openRename(item)">改名</button>
                <button v-if="!item.deleting" type="button" class="btn-row" :disabled="busy" @click="toggle(item)">
                  {{ item.enabled ? '停用' : '启用' }}
                </button>
                <button type="button" class="btn-row is-danger" :disabled="busy" @click="confirmDelete(item)">
                  {{ item.deleting ? '重试删除' : '删除' }}
                </button>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <BaseModal
      :open="uploadOpen"
      title="上传导购二维码"
      description="上传后以文件名显示并自动启用，可在列表中改名。"
      :width="620"
      :close-on-backdrop="!busy"
      @close="!busy && (uploadOpen = false)"
    >
      <input
        ref="fileInput"
        class="hidden"
        type="file"
        multiple
        accept=".png,.jpg,.jpeg,image/png,image/jpeg"
        @change="chooseFile"
      />

      <!-- 选择文件 -->
      <button
        type="button"
        class="flex w-full flex-col items-center gap-1 rounded-card border border-dashed border-neutral-300 px-4 py-6 transition-colors hover:border-brand-400 hover:bg-brand-50/40 disabled:cursor-not-allowed disabled:opacity-60"
        :disabled="busy"
        @click="pickFile"
      >
        <BaseIcon name="upload" :size="22" class="text-brand-500" />
        <span class="text-caption font-medium text-neutral-800">点击选择文件</span>
        <span class="text-micro text-neutral-400">PNG / JPG，可多选，单张不超过 5 MiB</span>
      </button>

      <!-- 已选文件清单 -->
      <ul v-if="files.length > 0" class="mt-3 max-h-[260px] space-y-2 overflow-y-auto">
        <li v-for="(item, index) in files" :key="`${item.name}-${item.size}-${item.lastModified}-${index}`" class="rounded-control border border-neutral-100 px-3 py-2">
          <div class="flex items-start gap-2">
            <div class="min-w-0 flex-1">
              <p class="truncate text-caption font-medium text-neutral-900">{{ item.name }}</p>
              <p class="mt-0.5 text-micro text-neutral-400">{{ formatBytes(item.size) }}</p>
            </div>
            <button
              v-if="!busy"
              type="button"
              class="shrink-0 text-neutral-400 hover:text-feedback-danger"
              title="移除"
              @click="removeFile(index)"
            >
              <BaseIcon name="close" :size="14" />
            </button>
          </div>
        </li>
      </ul>

      <p v-if="formError" role="alert" class="mt-2 text-micro text-feedback-danger">{{ formError }}</p>

      <template #footer>
        <button type="button" class="btn btn-secondary btn-sm" :disabled="busy" @click="uploadOpen = false">取消</button>
        <button type="button" class="btn btn-primary btn-sm" :disabled="busy || files.length === 0" @click="upload">
          {{ busy ? '上传中…' : `上传${files.length > 1 ? `（${files.length}）` : ''}` }}
        </button>
      </template>
    </BaseModal>

    <BaseModal :open="!!renaming" title="修改图片名称" :close-on-backdrop="!busy" @close="!busy && (renaming = null)">
      <form id="guide-qr-rename" class="space-y-4" @submit.prevent="rename">
        <label class="block">
          <span class="label">图片名称</span>
          <input v-model="renameName" type="text" required class="input" :disabled="busy" />
        </label>
        <p class="help-text">只修改后台显示的名称，不影响二维码或分享链接。</p>
        <p v-if="renameError" role="alert" class="error-text">{{ renameError }}</p>
      </form>
      <template #footer>
        <button type="button" class="btn btn-secondary btn-sm" :disabled="busy" @click="renaming = null">取消</button>
        <button type="submit" form="guide-qr-rename" class="btn btn-primary btn-sm" :disabled="busy">
          {{ busy ? '正在保存…' : '保存' }}
        </button>
      </template>
    </BaseModal>

    <BaseModal :open="!!preview" title="导购二维码预览" @close="preview = null">
      <GuideQRImage
        v-if="preview"
        :key="preview.id"
        :id="preview.id"
        :alt="`${preview.name} 的二维码`"
        class="mx-auto h-[min(60vw,340px)] w-full rounded-control border border-neutral-100"
      />
      <p v-if="preview" class="mt-3 text-center text-caption text-neutral-600">{{ preview.name }}</p>
    </BaseModal>

    <BaseModal :open="!!deleting" title="删除导购二维码" :close-on-backdrop="!busy" @close="!busy && (deleting = null)">
      <p class="text-caption text-neutral-600">删除「{{ deleting?.name }}」后：</p>
      <ul class="mt-2 space-y-1 text-caption text-neutral-500">
        <li>· 会从分享页下架，并删除 OSS 中的图片</li>
        <li>· 临时下架请改用「停用」，删除后不能恢复</li>
      </ul>
      <p class="mt-3 text-caption text-feedback-danger">此操作不可撤销，是否继续？</p>
      <p v-if="deleteError" role="alert" class="error-text">{{ deleteError }}</p>
      <template #footer>
        <button type="button" class="btn btn-secondary btn-sm" :disabled="busy" @click="deleting = null">取消</button>
        <button type="button" class="btn btn-danger btn-sm" :disabled="busy" @click="remove">
          {{ busy ? '正在删除…' : '确认删除' }}
        </button>
      </template>
    </BaseModal>
  </div>
</template>
