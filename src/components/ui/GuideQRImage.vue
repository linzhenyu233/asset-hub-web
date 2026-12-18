<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { guideQRApi } from '../../api/guideQr'

const props = defineProps<{ id: string; alt: string; lazy?: boolean }>()
const host = ref<HTMLElement | null>(null)
const src = ref('')
const failed = ref(false)
let observer: IntersectionObserver | undefined
let disposed = false

async function load() {
  try {
    const image = await guideQRApi.image(props.id)
    if (!disposed) src.value = URL.createObjectURL(image)
  } catch {
    if (!disposed) failed.value = true
  }
}

onMounted(() => {
  if (!props.lazy || !host.value || !('IntersectionObserver' in window)) {
    void load()
    return
  }
  observer = new IntersectionObserver((entries) => {
    if (!entries.some((entry) => entry.isIntersecting)) return
    observer?.disconnect()
    void load()
  })
  observer.observe(host.value)
})

onBeforeUnmount(() => {
  disposed = true
  observer?.disconnect()
  if (src.value) URL.revokeObjectURL(src.value)
})
</script>

<template>
  <div ref="host" class="grid place-items-center overflow-hidden bg-white text-center">
    <img v-if="src && !failed" :src="src" :alt="alt" class="h-full w-full object-contain" @error="failed = true" />
    <span v-else class="px-1 text-[10px] leading-tight text-neutral-500">{{ failed ? '加载失败' : '加载中' }}</span>
  </div>
</template>
