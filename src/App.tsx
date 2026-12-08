import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Sidebar } from './components/Sidebar'
import { FormatCard } from './components/FormatCard'
import { FORMATS, MAX_FILES, MAX_FILE_SIZE_MB } from './constants'
import { getDefaultPos, getMaxCropSize } from './utils/crop'
import type { ImageFile } from './types'
import { deleteDraft, readDraft, saveDraft } from './utils/draft'
import type { Edits, Pos, Rect } from './utils/draft'
import { createExample } from './utils/example'
import { renderReview } from './utils/review'

const SESSION_KEY = 'scp_session_v1'

interface StoredImage { id: string; name: string; dataUrl: string; width: number; height: number }

const EMPTY_EDITS: Edits = { positions: {}, mark: null }

async function toDataUrl(objectUrl: string): Promise<string> {
  const blob = await fetch(objectUrl).then(r => r.blob())
  return new Promise((res, rej) => {
    const reader = new FileReader()
    reader.onload = () => res(reader.result as string)
    reader.onerror = rej
    reader.readAsDataURL(blob)
  })
}

function fromDataUrl(dataUrl: string): string {
  const [header, b64] = dataUrl.split(',')
  const mime = header.match(/:(.*?);/)![1]
  const bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0))
  return URL.createObjectURL(new Blob([bytes], { type: mime }))
}

function loadSession(): { images: ImageFile[]; activeIdx: number; edits?: Record<string, Edits> } | null {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY)
    if (!raw) return null
    const { images, activeIdx, edits } = JSON.parse(raw) as { images: StoredImage[]; activeIdx: number; edits?: Record<string, Edits> }
    return {
      images: images.map(s => ({ id: s.id, name: s.name, url: fromDataUrl(s.dataUrl), width: s.width, height: s.height })),
      activeIdx,
      edits,
    }
  } catch { return null }
}

function loadImageFile(file: File): Promise<ImageFile> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () =>
      resolve({ id: `${Date.now()}_${Math.random()}`, name: file.name, url, width: img.naturalWidth, height: img.naturalHeight })
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('Не удалось открыть изображение'))
    }
    img.src = url
  })
}

const _initialSession = loadSession() ?? { images: [] as ImageFile[], activeIdx: -1 }

export default function App() {
  const [images, setImages] = useState<ImageFile[]>(_initialSession.images)
  const [activeIdx, setActiveIdx] = useState<number>(_initialSession.activeIdx)
  const [isDragging, setIsDragging] = useState(false)
  const dragCounter = useRef(0)

  const [edits, setEdits] = useState<Record<string, Edits>>(() => 'edits' in _initialSession ? _initialSession.edits ?? {} : {})
  const [showSafeZone, setShowSafeZone] = useState(true)
  const [markMode, setMarkMode] = useState(false)
  const [draftExists, setDraftExists] = useState(false)
  const [draftBusy, setDraftBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [exporting, setExporting] = useState(false)
  const canCopyImage = typeof ClipboardItem !== 'undefined' && Boolean(navigator.clipboard?.write)
  const operationPending = useRef(false)
  const activeImage = images[activeIdx]
  const { positions, mark: markRect } = edits[activeImage?.id] ?? EMPTY_EDITS

  useEffect(() => {
    let current = true
    void readDraft().then(draft => { if (current) setDraftExists(Boolean(draft)) }).catch(() => {})
    return () => { current = false }
  }, [])

  const handlePosChange = (formatId: string, pos: Pos) => {
    if (!activeImage) return
    const id = activeImage.id
    setEdits(prev => {
      const edit = prev[id] ?? EMPTY_EDITS
      return { ...prev, [id]: { ...edit, positions: { ...edit.positions, [formatId]: pos } } }
    })
  }

  const handleMarkRect = (mark: Rect | null) => {
    if (!activeImage) return
    const id = activeImage.id
    setEdits(prev => ({ ...prev, [id]: { ...(prev[id] ?? EMPTY_EDITS), mark } }))
  }

  const updateDraft = async (action: 'save' | 'restore' | 'delete') => {
    if (operationPending.current) return
    operationPending.current = true
    setDraftBusy(true)
    try {
      if (action === 'save') {
        const stored = await Promise.all(images.map(async ({ url, ...image }) => ({
          ...image, blob: await fetch(url).then(response => response.blob()),
        })))
        await saveDraft({ images: stored, activeIdx, edits })
        setDraftExists(true)
        setNotice('Черновик сохранён в этом браузере.')
      } else if (action === 'restore') {
        const draft = await readDraft()
        if (!draft) {
          setDraftExists(false)
          setNotice('Сохранённый черновик не найден.')
          return
        }
        const restored = draft.images.map(({ blob, ...image }) => ({ ...image, url: URL.createObjectURL(blob) }))
        setImages(restored)
        setActiveIdx(draft.activeIdx)
        setEdits(draft.edits)
        setNotice('Черновик открыт.')
      } else {
        await deleteDraft()
        setDraftExists(false)
        setNotice('Сохранённый черновик удалён.')
      }
    } catch {
      setNotice('Не удалось выполнить действие. Проверьте, разрешено ли браузеру хранить данные сайта.')
    } finally {
      operationPending.current = false
      setDraftBusy(false)
    }
  }

  const tryExample = async () => {
    if (operationPending.current) return
    operationPending.current = true
    setDraftBusy(true)
    try {
      const example = await loadImageFile(await createExample())
      setEdits(prev => ({ ...prev, [example.id]: { positions: {}, mark: { x: 764, y: 104, w: 124, h: 60 } } }))
      setImages([example])
      setActiveIdx(0)
      setMarkMode(false)
      setShowSafeZone(true)
    } catch {
      setNotice('Не удалось открыть пример.')
    } finally {
      operationPending.current = false
      setDraftBusy(false)
    }
  }

  // Intersection of the simulated crop frames
  const safeZone = useMemo((): Rect | null => {
    if (!activeImage) return null
    let x1 = 0, y1 = 0
    let x2 = activeImage.width, y2 = activeImage.height
    for (const fmt of FORMATS) {
      const { w, h } = getMaxCropSize(activeImage.width, activeImage.height, fmt.ratio)
      const pos = positions[fmt.id] ?? getDefaultPos(activeImage.width, activeImage.height, fmt.ratio)
      x1 = Math.max(x1, pos.x)
      y1 = Math.max(y1, pos.y)
      x2 = Math.min(x2, pos.x + w)
      y2 = Math.min(y2, pos.y + h)
    }
    if (x2 <= x1 || y2 <= y1) return null
    return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 }
  }, [activeImage, positions])

  const validMark = markRect && markRect.w >= 5 && markRect.h >= 5 ? markRect : null

  const markInSafeZone = validMark && safeZone
    && validMark.x >= safeZone.x && validMark.y >= safeZone.y
    && validMark.x + validMark.w <= safeZone.x + safeZone.w
    && validMark.y + validMark.h <= safeZone.y + safeZone.h

  const copySafeZone = async () => {
    if (!safeZone) return
    const { x, y, w, h } = safeZone
    const coords = 'Безопасная зона · пиксели оригинала\n'
      + 'X: ' + Math.round(x) + '–' + Math.round(x + w) + ' · Y: ' + Math.round(y) + '–' + Math.round(y + h)
    try {
      await navigator.clipboard.writeText(coords)
      setNotice('Координаты безопасной зоны скопированы.')
    } catch {
      setNotice('Не удалось скопировать координаты. ' + coords)
    }
  }

  const exportFormats = async (copy: boolean) => {
    if (!activeImage || exporting) return
    setExporting(true)
    setNotice('')
    try {
      const formats = FORMATS.map(format => ({
        label: format.dims + ' — ' + format.label,
        frame: {
          ...(positions[format.id] ?? getDefaultPos(activeImage.width, activeImage.height, format.ratio)),
          ...getMaxCropSize(activeImage.width, activeImage.height, format.ratio),
        },
      }))
      const png = renderReview(activeImage, formats, showSafeZone ? safeZone : null, validMark)
      if (copy) {
        void png.catch(() => {})
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })])
        setNotice('Картинка с четырьмя форматами скопирована.')
      } else {
        const url = URL.createObjectURL(await png)
        const link = document.createElement('a')
        link.href = url
        link.download = activeImage.name.replace(/\.[^.]+$/, '') + '-4-формата.png'
        link.click()
        setTimeout(() => URL.revokeObjectURL(url), 1000)
        setNotice('PNG с четырьмя форматами скачан.')
      }
    } catch {
      setNotice(copy ? 'Не удалось скопировать картинку. Попробуйте скачать PNG.' : 'Не удалось создать PNG.')
    } finally {
      setExporting(false)
    }
  }

  const handleFilesAdded = useCallback(async (fileList: FileList) => {
    if (operationPending.current || images.length >= MAX_FILES) return
    operationPending.current = true
    const remaining = MAX_FILES - images.length
    const files = Array.from(fileList)
      .filter(f => f.type.match(/image\/(jpeg|png)/))
      .slice(0, remaining)

    if (fileList.length > remaining) {
      alert(`Можно загрузить не более ${MAX_FILES} файлов. Будет добавлено ${remaining}.`)
    }

    const oversized = files.filter(f => f.size > MAX_FILE_SIZE_MB * 1024 * 1024)
    if (oversized.length) {
      alert(`Пропущено ${oversized.length} файл(ов) больше ${MAX_FILE_SIZE_MB} МБ.`)
    }

    const valid = files.filter(f => f.size <= MAX_FILE_SIZE_MB * 1024 * 1024)
    const results = await Promise.allSettled(valid.map(loadImageFile))
    operationPending.current = false
    const loaded = results.flatMap(result => result.status === 'fulfilled' ? [result.value] : [])
    if (loaded.length < valid.length) setNotice('Некоторые файлы не удалось открыть. Проверьте, что это исправные JPG или PNG.')

    setImages(prev => {
      const accepted = loaded.slice(0, MAX_FILES - prev.length)
      const next = [...prev, ...accepted]
      if (prev.length === 0 && loaded.length > 0) setActiveIdx(0)
      return next
    })
  }, [images.length])

  useEffect(() => {
    const onDragEnter = () => { dragCounter.current++; setIsDragging(true) }
    const onDragLeave = () => { dragCounter.current--; if (dragCounter.current === 0) setIsDragging(false) }
    const onDragOver = (e: DragEvent) => e.preventDefault()
    const onDrop = (e: DragEvent) => {
      e.preventDefault()
      dragCounter.current = 0
      setIsDragging(false)
      if (e.dataTransfer?.files) handleFilesAdded(e.dataTransfer.files)
    }

    document.addEventListener('dragenter', onDragEnter)
    document.addEventListener('dragleave', onDragLeave)
    document.addEventListener('dragover', onDragOver)
    document.addEventListener('drop', onDrop)
    return () => {
      document.removeEventListener('dragenter', onDragEnter)
      document.removeEventListener('dragleave', onDragLeave)
      document.removeEventListener('dragover', onDragOver)
      document.removeEventListener('drop', onDrop)
    }
  }, [handleFilesAdded])

  useEffect(() => {
    if (images.length === 0) {
      sessionStorage.removeItem(SESSION_KEY)
      return
    }
    let current = true
    const timer = setTimeout(async () => {
      try {
        const stored: StoredImage[] = await Promise.all(
          images.map(async img => ({
            id: img.id, name: img.name, width: img.width, height: img.height,
            dataUrl: await toDataUrl(img.url),
          }))
        )
        if (current) sessionStorage.setItem(SESSION_KEY, JSON.stringify({ images: stored, activeIdx, edits }))
      } catch {
        // QuotaExceededError — молча пропускаем
      }
    }, 600)
    return () => { current = false; clearTimeout(timer) }
  }, [images, activeIdx, edits])

  const handleDelete = useCallback((idx: number) => {
    const removed = images[idx]
    URL.revokeObjectURL(removed.url)
    setEdits(prev => {
      const next = { ...prev }
      delete next[removed.id]
      return next
    })
    const next = images.filter((_, i) => i !== idx)
    setImages(next)
    if (next.length === 0) {
      setActiveIdx(-1)
    } else if (activeIdx === idx) {
      setActiveIdx(Math.min(idx, next.length - 1))
    } else if (idx < activeIdx) {
      setActiveIdx(activeIdx - 1)
    }
  }, [images, activeIdx])

  return (
    <div className="flex flex-col md:flex-row h-dvh overflow-hidden">
      <Sidebar
        images={images}
        activeIdx={activeIdx}
        onSelect={setActiveIdx}
        onFilesAdded={handleFilesAdded}
        onDelete={handleDelete}
      />

      <main className="flex-1 min-w-0 overflow-y-auto bg-[#f2f2f2]">
        {isDragging && (
          <div className="fixed inset-0 z-50 bg-orange-50/90 border-4 border-dashed border-[#FC3F1D] flex items-center justify-center pointer-events-none">
            <div className="text-center">
              <div className="text-5xl mb-3">📂</div>
              <div className="text-[#FC3F1D] text-xl font-semibold">Отпустите файлы для загрузки</div>
            </div>
          </div>
        )}

        {notice && <p role="status" className="px-6 pt-3 text-sm text-gray-700">{notice}</p>}
        {!activeImage ? (
          <div className="flex flex-col items-center justify-center min-h-full text-center px-5 py-8 gap-4">
            <div className="text-6xl opacity-20">🖼️</div>
            <h2 className="text-2xl font-bold text-gray-300">Загрузите креативы</h2>
            <p className="text-sm text-gray-400 max-w-xs leading-relaxed">
              Загрузите JPG или PNG — и сразу увидите все варианты кадрирования в форматах РСЯ Яндекс Директ
            </p>
            <p className="text-xs text-gray-600">Креативы обрабатываются в браузере.</p>
            <button type="button" disabled={draftBusy} onClick={tryExample} className="rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-semibold">Попробовать на примере</button>
            {draftExists && <div className="flex flex-wrap justify-center gap-3 text-xs">
              <button disabled={draftBusy} onClick={() => void updateDraft('restore')} className="underline">Открыть сохранённый черновик</button>
              <button disabled={draftBusy} onClick={() => void updateDraft('delete')} className="underline">Удалить сохранённое</button>
            </div>}
          </div>
        ) : (
          <div className="p-6">
            <div className="mb-4">
              <h1 className="text-xl font-bold truncate">{activeImage.name}</h1>
              <p className="text-sm text-gray-400 mt-0.5">
                {activeImage.width} × {activeImage.height} px&nbsp;&nbsp;·&nbsp;&nbsp;{FORMATS.length} форматов РСЯ
              </p>
            </div>

            {/* Toolbar */}
            <div className="flex items-center gap-2 mb-5 flex-wrap">
              <div className="relative group/safe">
                <button
                  onClick={() => setShowSafeZone(v => !v)}
                  aria-pressed={showSafeZone}
                  className={`text-xs font-medium px-3 py-1.5 rounded-lg border transition-colors cursor-pointer ${
                    showSafeZone
                      ? 'bg-teal-50 border-teal-400 text-teal-700'
                      : 'bg-white border-gray-200 text-gray-500 hover:border-gray-300'
                  }`}
                >
                  {showSafeZone ? '✓ ' : ''}Безопасная зона
                </button>
                <div className="absolute left-0 top-full mt-1.5 z-50 hidden group-hover/safe:block group-focus-within/safe:block w-64 bg-gray-900 text-white text-[11px] leading-relaxed px-3 py-2 rounded-lg shadow-lg pointer-events-none">
                  Бирюзовая область попадает во все четыре текущие рамки. Фактическое кадрирование зависит от места показа в Директе.
                </div>
              </div>

              <div className="relative group/mark">
                <button
                  onClick={() => setMarkMode(value => !value)}
                  aria-pressed={markMode}
                  className={`text-xs font-medium px-3 py-1.5 rounded-lg border transition-colors cursor-pointer ${
                    markMode
                      ? 'bg-orange-50 border-[#FC3F1D] text-[#FC3F1D]'
                      : 'bg-white border-gray-200 text-gray-500 hover:border-gray-300'
                  }`}
                >
                  {markMode ? '✏ Разметка: вкл' : '✏ Режим разметки'}
                </button>
                <div className="absolute right-0 top-full mt-1.5 z-50 hidden group-hover/mark:block group-focus-within/mark:block w-60 bg-gray-900 text-white text-[11px] leading-relaxed px-3 py-2 rounded-lg shadow-lg pointer-events-none">
                  Обведите важный элемент, чтобы проверить, входит ли выделенная область в безопасную зону. Выделение можно включить в экспорт правки.
                </div>
              </div>

              <button type="button" disabled={!safeZone} onClick={() => void copySafeZone()}
                className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium disabled:opacity-50">
                Копировать координаты безопасной зоны
              </button>

              {markMode && (
                <span role="status" className="text-xs font-medium text-gray-700">
                  {!validMark ? 'Нарисуйте область на любой карточке'
                    : !safeZone ? 'У текущих рамок нет общей зоны'
                    : markInSafeZone ? 'Выделение целиком в безопасной зоне'
                    : 'Выделение выходит за пределы безопасной зоны'}
                </span>
              )}

              {validMark && <button onClick={() => handleMarkRect(null)} className="text-xs underline">Убрать выделение</button>}
              <button disabled={draftBusy} onClick={() => void updateDraft('save')} className="text-xs underline">Сохранить на этом устройстве</button>
              {draftExists && <button disabled={draftBusy} onClick={() => void updateDraft('delete')} className="text-xs underline">Удалить сохранённое</button>}
            </div>

            <div className="mb-4 flex flex-wrap items-center gap-2">
              {canCopyImage && (
                <button type="button" disabled={exporting} onClick={() => void exportFormats(true)}
                  className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-xs font-semibold disabled:opacity-50">
                  Скопировать 4 формата
                </button>
              )}
              <button type="button" disabled={exporting} onClick={() => void exportFormats(false)}
                className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-xs font-semibold disabled:opacity-50">
                Скачать 4 формата в PNG
              </button>
            </div>

            <div className="grid gap-5" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(min(280px, 100%), 1fr))' }}>
              {FORMATS.map(fmt => {
                const pos = positions[fmt.id] ?? getDefaultPos(activeImage.width, activeImage.height, fmt.ratio)
                return (
                  <FormatCard
                    key={`${activeImage.id}_${fmt.id}`}
                    image={activeImage}
                    format={fmt}
                    pos={pos}
                    onPosChange={(newPos) => handlePosChange(fmt.id, newPos)}
                    safeZone={showSafeZone ? safeZone : null}
                    markMode={markMode}
                    markRect={validMark}
                    onMarkRect={handleMarkRect}
                  />
                )
              })}
            </div>
          </div>
        )}
      </main>
    </div>
  )
}
