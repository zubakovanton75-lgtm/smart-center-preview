import type { ImageFile } from '../types'

export type Pos = { x: number; y: number }
export type Rect = Pos & { w: number; h: number }
export type Edits = { positions: Record<string, Pos>; mark: Rect | null }
export type Draft = {
  images: Array<Omit<ImageFile, 'url'> & { blob: Blob }>
  activeIdx: number
  edits: Record<string, Edits>
}

async function access<T>(mode: IDBTransactionMode, operation: (store: IDBObjectStore) => IDBRequest<T>) {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('smart-center-preview', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('draft')
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = db.transaction('draft', mode)
      const request = operation(transaction.objectStore('draft'))
      transaction.oncomplete = () => resolve(request.result)
      transaction.onabort = () => reject(transaction.error)
    })
  } finally {
    db.close()
  }
}

export const readDraft = (): Promise<Draft | undefined> => access('readonly', store => store.get('current'))
export const saveDraft = (draft: Draft) => access('readwrite', store => store.put(draft, 'current'))
export const deleteDraft = () => access('readwrite', store => store.delete('current'))
