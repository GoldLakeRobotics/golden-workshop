import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useRef, useState } from 'react'
import { coverBytes } from '../../cloud/workspace'
import { db } from '../../data/db'

interface Props {
  alt: string
  className: string
}

export function Picture({ bytes, type, alt, className, width, height }: Props & { bytes: ArrayBuffer; type: string; width?: number; height?: number }) {
  const ref = useRef<HTMLImageElement>(null)
  useEffect(() => {
    const url = URL.createObjectURL(new Blob([bytes], { type }))
    ref.current!.src = url
    return () => URL.revokeObjectURL(url)
  }, [bytes, type])
  return <img ref={ref} alt={alt} width={width} height={height} className={className} />
}

function DeviceCover({ imageId, ...props }: Props & { imageId: string }) {
  const image = useLiveQuery(() => db.images.get(imageId), [imageId])
  return image ? <Picture bytes={image.bytes} type={image.type} width={image.width} height={image.height} {...props} /> : null
}

/** Fetched through the API only once it is near the screen, so a long list does not download every picture at once. */
function CloudCover({ imageId, alt, className }: Props & { imageId: string }) {
  const holder = useRef<HTMLSpanElement>(null)
  const [near, setNear] = useState(false)
  const [loaded, setLoaded] = useState<{ id: string; bytes: ArrayBuffer | null } | null>(null)

  useEffect(() => {
    if (near || !holder.current) return
    const observer = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setNear(true), { rootMargin: '200px' })
    observer.observe(holder.current)
    return () => observer.disconnect()
  }, [near])

  useEffect(() => {
    if (!near) return
    let live = true
    coverBytes(imageId).then(
      (bytes) => live && setLoaded({ id: imageId, bytes }),
      () => live && setLoaded({ id: imageId, bytes: null }),
    )
    return () => void (live = false)
  }, [near, imageId])

  const current = loaded?.id === imageId ? loaded : null
  if (current?.bytes) return <Picture bytes={current.bytes} type="image/webp" alt={alt} className={className} />
  return (
    <span ref={holder} className={`${className} flex min-h-10 min-w-10 items-center justify-center bg-panel text-xs text-muted`}>
      {current ? 'Picture unavailable' : ''}
    </span>
  )
}

export function CoverImage({ cloud, ...props }: Props & { imageId: string; cloud: boolean }) {
  return cloud ? <CloudCover {...props} /> : <DeviceCover {...props} />
}
