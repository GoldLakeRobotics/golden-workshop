// The private bucket, through its S3 interface. The platform gives the function the endpoint and credentials; they never
// leave it, and the app never talks to storage itself (specification section 25).
import { AwsClient } from 'aws4fetch'

export interface Storage {
  put(key: string, bytes: ArrayBuffer): Promise<void>
  /** null when there is no such object. */
  get(key: string): Promise<ArrayBuffer | null>
  /** Succeeds when the object is gone, including when it never existed. */
  remove(key: string): Promise<void>
}

export const BUCKET = 'workspace-files'

export function s3Storage(options: { endpoint: string; region: string; accessKeyId: string; secretAccessKey: string }): Storage {
  const client = new AwsClient({ accessKeyId: options.accessKeyId, secretAccessKey: options.secretAccessKey, region: options.region, service: 's3', retries: 2 })
  const url = (key: string) => `${options.endpoint.replace(/\/$/, '')}/${BUCKET}/${key}` // path-style, as storage requires
  const failed = (what: string, status: number) => new Error(`Storage ${what} failed with ${status}`)
  return {
    async put(key, bytes) {
      const response = await client.fetch(url(key), { method: 'PUT', body: bytes, headers: { 'content-type': 'image/webp' } })
      if (!response.ok) throw failed('put', response.status)
    },
    async get(key) {
      const response = await client.fetch(url(key))
      if (response.status === 404) return null
      if (!response.ok) throw failed('get', response.status)
      return response.arrayBuffer()
    },
    async remove(key) {
      const response = await client.fetch(url(key), { method: 'DELETE' })
      if (!response.ok && response.status !== 404) throw failed('delete', response.status)
    },
  }
}
