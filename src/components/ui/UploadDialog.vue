<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { adminAssetApi } from '../../api'
import type { AssetType, CategoryCode } from '../../api/types'
import { makeRequestId, runUpload } from '../../composables/useUpload'
import { useToast } from '../../composables/useToast'
import { archiveMimeOf, inspectFile, isArchiveMime, mimeLabel } from '../../utils/fileType'
import { formatBytes } from '../../utils/format'
import { pathOf } from '../../stores/categoryTree'
import BaseIcon from './BaseIcon.vue'
import BaseModal from './BaseModal.vue'

const props = defineProps<{
  open: boolean
  /** 上传目标文件夹；入口只在文件夹内出现，因此这里为空时不提供上传 */
  folderId: string
}>()

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'uploaded'): void
}>()

const { error: toastError, success } = useToast()

const MAX_FILES = 30

interface Entry {
  key: string
  file: File
  name: string
  type: AssetType | ''
  mimeType: string
  inspecting: boolean
  error: string
  status: 'idle' | 'uploading' | 'done' | 'failed'
  percent: number
}

const fileInput = ref<HTMLInputElement | null>(null)
const entries = ref<Entry[]>([])
const publishAfterUpload = ref(true)
const uploading = ref(false)

const folderPath = computed(() =>
  props.folderId ? pathOf(props.folderId).map((node) => node.name).join(' / ') : '',
)

const canPick = computed(() => Boolean(props.folderId))
const hasError = computed(() => entries.value.some((entry) => Boolean(entry.error) || entry.inspecting))
const canSubmit = computed(
  () => canPick.value && !uploading.value && entries.value.length > 0 && !hasError.value,
)

function assetTypeOf(mime: string): AssetType | '' {
  if (mime.startsWith('image/')) return 'IMAGE'
  if (mime.startsWith('video/')) return 'VIDEO'
  if (isArchiveMime(mime)) return 'ARCHIVE'
  return ''
}

/** 后端分类仍必填：按文件真实类型映射，不再让用户手选 */
function backendCategoryOf(type: AssetType): CategoryCode {
  if (type === 'VIDEO') return 'VIDEO'
  if (type === 'ARCHIVE') return 'COMPANY'
  return 'IMAGE'
}

function typeLabel(type: AssetType | ''): string {
  if (type === 'IMAGE') return '图片'
  if (type === 'VIDEO') return '视频'
  if (type === 'ARCHIVE') return '压缩包'
  return '未知'
}

function pickFiles() {
  if (!canPick.value || uploading.value) return
  fileInput.value?.click()
}

function reset() {
  entries.value = []
  uploading.value = false
  publishAfterUpload.value = true
}

watch(
  () => props.open,
  (open) => {
    if (!open) return
    reset()
    // 点上传就直接弹系统选文件窗口
    if (canPick.value) nextTick(() => fileInput.value?.click())
  },
)

async function onPick(event: Event) {
  const input = event.target as HTMLInputElement
  const picked = [...(input.files ?? [])]
  input.value = ''
  const room = MAX_FILES - entries.value.length
  if (picked.length > room) toastError(`一次最多 ${MAX_FILES} 个文件，已截取前 ${Math.max(room, 0)} 个`)

  for (const file of picked.slice(0, Math.max(room, 0))) {
    const entry: Entry = {
      key: `${file.name}-${file.size}-${file.lastModified}-${Math.random()}`,
      file,
      name: file.name.replace(/\.[^.]+$/, ''),
      type: '',
      mimeType: '',
      inspecting: true,
      error: '',
      status: 'idle',
      percent: 0,
    }
    entries.value.push(entry)
    const inspection = await inspectFile(file, archiveMimeOf(file.name))
    entry.mimeType = inspection.mimeType
    entry.type = assetTypeOf(inspection.mimeType)
    entry.inspecting = false
    if (inspection.unsupported) entry.error = '文件类型不支持'
    else if (!entry.type) entry.error = '无法识别文件类型'
  }
}

function removeEntry(index: number) {
  if (uploading.value) return
  entries.value.splice(index, 1)
}

async function submit() {
  if (!canSubmit.value) return
  uploading.value = true
  let done = 0

  for (const entry of entries.value) {
    if (entry.status === 'done') {
      done += 1
      continue
    }
    entry.status = 'uploading'
    entry.percent = 0
    entry.error = ''
    try {
      const type = entry.type as AssetType
      const session = await runUpload({
        file: entry.file,
        purpose: 'MATERIAL',
        categoryCode: backendCategoryOf(type),
        assetType: type,
        mimeType: entry.mimeType,
        requestId: makeRequestId('material'),
        onProgress: (value) => {
          entry.percent = value
        },
      })
      const created = await adminAssetApi.create({
        name: entry.name.trim() || entry.file.name,
        uploadSessionId: session.id,
        // v3.5.0 起创建素材必须带文件夹
        folderId: props.folderId,
      })
      if (publishAfterUpload.value) await adminAssetApi.publish(created.assetId)
      entry.status = 'done'
      entry.percent = 100
      done += 1
    } catch (error) {
      entry.status = 'failed'
      entry.error = error instanceof Error ? error.message : '上传失败，请重试'
    }
  }

  uploading.value = false
  if (done > 0) emit('uploaded')
  const failed = entries.value.filter((entry) => entry.status === 'failed').length
  if (failed > 0) {
    toastError(`${failed} 个文件上传失败，修正后可重试`)
    return
  }
  success(`已上传 ${done} 个素材`)
  emit('close')
}
</script>

<template>
  <BaseModal
    :open="open"
    title="上传素材"
    description="文件会放进当前文件夹，按真实类型自动识别。"
    :width="620"
    :close-on-backdrop="!uploading"
    @close="!uploading && emit('close')"
  >
    <!-- 上传目标 -->
    <div class="mb-4 flex flex-wrap items-center gap-2 rounded-control bg-neutral-50 px-3.5 py-2.5">
      <BaseIcon name="folder" :size="16" class="shrink-0 text-neutral-400" />
      <span class="text-caption text-neutral-500">上传到</span>
      <span class="min-w-0 truncate text-caption font-medium text-neutral-900">
        {{ folderPath || '请先进入一个文件夹' }}
      </span>
    </div>

    <input
      ref="fileInput"
      class="hidden"
      type="file"
      multiple
      accept="image/*,video/*,.zip,.rar,.7z,.tar,.gz,.tgz"
      @change="onPick"
    />

    <!-- 选择文件 -->
    <button
      type="button"
      class="flex w-full flex-col items-center gap-1 rounded-card border border-dashed border-neutral-300 px-4 py-6 transition-colors"
      :class="canPick ? 'hover:border-brand-400 hover:bg-brand-50/40' : 'cursor-not-allowed opacity-60'"
      :disabled="!canPick || uploading"
      @click="pickFiles"
    >
      <BaseIcon name="upload" :size="22" class="text-brand-500" />
      <span class="text-caption font-medium text-neutral-800">点击选择文件</span>
      <span class="text-micro text-neutral-400">图片 / 视频 / 压缩包，可多选，最多 {{ MAX_FILES }} 个</span>
    </button>

    <!-- 文件清单 -->
    <ul v-if="entries.length > 0" class="mt-3 max-h-[260px] space-y-2 overflow-y-auto">
      <li
        v-for="(entry, index) in entries"
        :key="entry.key"
        class="rounded-control border border-neutral-100 px-3 py-2"
      >
        <div class="flex items-start gap-2">
          <div class="min-w-0 flex-1">
            <input
              v-model="entry.name"
              class="w-full rounded-control border border-transparent bg-transparent px-0 text-caption font-medium text-neutral-900 focus:border-neutral-200 focus:bg-neutral-0 focus:px-1.5 focus:py-0.5"
              maxlength="80"
              :disabled="uploading || entry.status === 'done'"
            />
            <p class="mt-0.5 flex flex-wrap items-center gap-x-2 text-micro text-neutral-400">
              <span>{{ typeLabel(entry.type) }} · {{ mimeLabel(entry.mimeType) }}</span>
              <span>{{ formatBytes(entry.file.size) }}</span>
              <span v-if="entry.inspecting">识别中…</span>
            </p>
            <p v-if="entry.error" class="mt-1 text-micro text-feedback-danger">{{ entry.error }}</p>
            <p v-else-if="entry.status === 'done'" class="mt-1 text-micro text-feedback-success">已上传</p>
            <div v-else-if="entry.status === 'uploading'" class="mt-1.5 h-1 w-full overflow-hidden rounded-pill bg-neutral-100">
              <div class="h-full rounded-pill bg-brand-500" :style="{ width: `${entry.percent}%` }" />
            </div>
          </div>
          <button
            v-if="!uploading && entry.status !== 'done'"
            type="button"
            class="shrink-0 text-neutral-400 hover:text-feedback-danger"
            title="移除"
            @click="removeEntry(index)"
          >
            <BaseIcon name="close" :size="14" />
          </button>
        </div>
      </li>
    </ul>

    <label class="mt-4 flex items-center gap-2 text-caption text-neutral-700">
      <input v-model="publishAfterUpload" type="checkbox" class="h-4 w-4 accent-brand-500" :disabled="uploading" />
      上传后直接上架（不勾则存为草稿，之后到素材管理上架）
    </label>

    <template #footer>
      <button type="button" class="btn btn-secondary btn-sm" :disabled="uploading" @click="emit('close')">
        取消
      </button>
      <button type="button" class="btn btn-primary btn-sm" :disabled="!canSubmit" @click="submit">
        {{ uploading ? '上传中…' : `上传${entries.length > 1 ? `（${entries.length}）` : ''}` }}
      </button>
    </template>
  </BaseModal>
</template>
