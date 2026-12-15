<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { resolveFileUrl } from '../../api/client'
import type { ApiErrorBody, PreviewResult } from '../../api/types'
import { previewImageUrl } from '../../composables/useAssetPreview'
import BaseIcon from './BaseIcon.vue'

const props = defineProps<{ preview: PreviewResult }>()
const emit = defineEmits<{ refresh: [] }>()
const preparing = ref(false)
const message = ref('')
const expired = ref(false)
const src = ref('')
const player = ref<HTMLVideoElement | null>(null)
const supported = computed(() => Boolean(props.preview.videoPreviewUrl && props.preview.videoPreviewStatusUrl))
const poster = computed(() => props.preview.thumbnailUrl ? previewImageUrl(props.preview) : '')
let active: AbortController | null = null
let pollTimer: number | undefined

function stopPolling() {
  active?.abort()
  active = null
  window.clearTimeout(pollTimer)
  preparing.value = false
}

function reset() {
  stopPolling()
  if (player.value) {
    player.value.pause()
    player.value.removeAttribute('src')
    player.value.load()
  }
  src.value = ''
  expired.value = false
  message.value = ''
}

watch(() => props.preview, reset, { flush: 'sync' })
onBeforeUnmount(reset)

function play() {
  if (expired.value) {
    emit('refresh')
    return
  }
  const { videoPreviewStatusUrl, videoPreviewUrl } = props.preview
  if (!videoPreviewStatusUrl || !videoPreviewUrl || active) return
  const statusUrl = resolveFileUrl(videoPreviewStatusUrl)
  const playbackUrl = resolveFileUrl(videoPreviewUrl)
  const controller = new AbortController()
  active = controller
  preparing.value = true
  message.value = '正在准备视频预览…'
  const deadline = Date.now() + 10 * 60_000

  async function check() {
    const timeout = window.setTimeout(() => {
      if (active !== controller) return
      stopPolling()
      message.value = '请求超时，请重试'
    }, 20_000)
    try {
      // 预览票据失效时刷新预览，保留当前登录会话。
      const response = await fetch(statusUrl, { signal: controller.signal })
      const result = (await response.json()) as ApiErrorBody & { status?: string }
      if (active !== controller) return
      if (!response.ok) {
        expired.value = result.error?.code === 'FILE_TICKET_INVALID'
        throw new Error(result.error?.message || '视频预览暂不可用')
      }
      if (result.status === 'READY') {
        stopPolling()
        message.value = ''
        src.value = playbackUrl
        return
      }
      if (!['BUSY', 'PROCESSING'].includes(result.status ?? '') || Date.now() >= deadline) {
        throw new Error('视频预览尚未准备好，请稍后重试')
      }
      message.value = result.status === 'BUSY' ? '视频预览排队中…' : '正在准备视频预览…'
      pollTimer = window.setTimeout(check, 3000)
    } catch (error) {
      if (active !== controller) return
      stopPolling()
      message.value = error instanceof Error && !(error instanceof SyntaxError || error instanceof TypeError)
        ? error.message
        : '视频预览暂不可用，请重试'
    } finally {
      window.clearTimeout(timeout)
    }
  }

  void check()
}

function playbackFailed(event: Event) {
  if (event.currentTarget !== player.value || !src.value) return
  src.value = ''
  message.value = '视频播放失败，请重试'
}
</script>

<template>
  <div class="relative aspect-[16/9] w-full overflow-hidden bg-black">
    <video
      v-if="src"
      ref="player"
      :src="src"
      :poster="poster || undefined"
      class="absolute inset-0 h-full w-full object-contain"
      controls
      autoplay
      playsinline
      @error="playbackFailed"
    />
    <template v-else>
      <img v-if="poster" :src="poster" alt="" class="absolute inset-0 h-full w-full object-contain" />
      <div class="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/25 px-4 text-center">
        <p v-if="message || !supported" role="status" class="rounded-control bg-black/75 px-3 py-2 text-caption text-white">
          {{ message || '视频预览需要更新后端服务' }}
        </p>
        <button v-if="supported && !preparing" type="button" class="btn btn-secondary btn-sm" @click="play">
          <BaseIcon :name="expired ? 'refresh' : 'video'" :size="16" />
          {{ expired ? '刷新预览' : message ? '重试播放' : '播放视频' }}
        </button>
      </div>
    </template>
  </div>
</template>
