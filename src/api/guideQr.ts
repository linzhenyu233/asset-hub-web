import { PREVIEW, request } from './client'

export interface GuideQR {
  id: string
  name: string
  enabled: boolean
  deleting: boolean
  createdAt: string
}

interface GuideQRList {
  items: GuideQR[]
  sharePath: string
}

const endpoint = '/dssczt/guide-qrs'
export const maxGuideQRBytes = 5 * 1024 * 1024
export const maxGuideQRNameChars = 80

// The preview environment never writes to OSS or advertises a live share link.
const demo = new Map<string, { item: GuideQR; image: File }>()
let sequence = 0

export const guideQRApi = {
  list: (): Promise<GuideQRList> => PREVIEW
    ? Promise.resolve({ items: Array.from(demo.values(), (entry) => ({ ...entry.item })).reverse(), sharePath: '' })
    : request(endpoint),
  upload: (image: File): Promise<GuideQR> => {
    if (PREVIEW) {
      const id = String(++sequence)
      const createdAt = new Intl.DateTimeFormat('sv-SE', {
        dateStyle: 'short', timeStyle: 'medium', timeZone: 'Asia/Shanghai',
      }).format(new Date())
      const filename = image.name.trim()
      const chars = Array.from(filename)
      const extension = filename.match(/\.(?:png|jpe?g)$/i)?.[0] ?? ''
      const name = chars.length > maxGuideQRNameChars
        ? chars.slice(0, maxGuideQRNameChars - extension.length).join('') + extension
        : filename
      const item = { id, name, enabled: true, deleting: false, createdAt }
      demo.set(id, { item, image })
      return Promise.resolve({ ...item })
    }
    const body = new FormData()
    body.set('image', image)
    return request(endpoint, { method: 'POST', body })
  },
  rename: async (id: string, name: string): Promise<void> => {
    if (PREVIEW) {
      const entry = demo.get(id)
      if (entry) entry.item.name = name
      return
    }
    await request(`${endpoint}/${id}/name`, { method: 'PUT', body: { name } })
  },
  setEnabled: async (id: string, enabled: boolean): Promise<void> => {
    if (PREVIEW) {
      const entry = demo.get(id)
      if (entry) entry.item.enabled = enabled
      return
    }
    await request(`${endpoint}/${id}/status`, { method: 'PUT', body: { enabled } })
  },
  remove: async (id: string): Promise<void> => {
    if (PREVIEW) {
      demo.delete(id)
      return
    }
    await request(`${endpoint}/${id}`, { method: 'DELETE' })
  },
  image: (id: string): Promise<Blob> => {
    if (!PREVIEW) return request(`${endpoint}/${id}/image`, { responseType: 'blob' })
    const image = demo.get(id)?.image
    return image ? Promise.resolve(image) : Promise.reject(new Error('二维码图片不存在'))
  },
}
