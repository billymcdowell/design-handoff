// A minimal `figma` global for running main-thread modules under Node.

const storage = new Map<string, unknown>()
export const opened: string[] = []
export const posted: unknown[] = []

const stub = {
  clientStorage: {
    async getAsync(key: string) {
      return storage.get(key)
    },
    async setAsync(key: string, value: unknown) {
      storage.set(key, value)
    },
    async deleteAsync(key: string) {
      storage.delete(key)
    },
  },
  openExternal(url: string) {
    opened.push(url)
  },
  notify() {},
  ui: {
    postMessage(message: unknown) {
      posted.push(message)
    },
  },
  mixed: Symbol("mixed"),
}

;(globalThis as unknown as { figma: typeof stub }).figma = stub

export function resetFigmaStub() {
  storage.clear()
  opened.length = 0
  posted.length = 0
}
