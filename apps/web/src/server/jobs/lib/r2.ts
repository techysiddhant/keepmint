import { promisify } from 'node:util'
import { gzip } from 'node:zlib'
import { AwsClient } from 'aws4fetch'
import { serverEnv } from '@/lib/env'
import { log } from '../log'

const gzipAsync = promisify(gzip)

type R2 = { client: AwsClient; base: string }
let r2: R2 | null | undefined

/** The R2 client, built on first use; null (with one warning) when R2 isn't configured. */
function getR2(): R2 | null {
  if (r2 !== undefined) return r2
  const env = serverEnv()
  r2 =
    env.R2_ACCOUNT_ID && env.R2_ACCESS_KEY_ID && env.R2_SECRET_ACCESS_KEY && env.R2_BUCKET
      ? {
          client: new AwsClient({
            accessKeyId: env.R2_ACCESS_KEY_ID,
            secretAccessKey: env.R2_SECRET_ACCESS_KEY,
            service: 's3',
            region: 'auto',
            // aws4fetch retries 10 times by default; one retry fits inside the job's time.
            retries: 1,
          }),
          base: `https://${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com/${env.R2_BUCKET}`,
        }
      : null
  if (!r2) log.warn('R2 not configured: page copies will not be stored')
  return r2
}

/**
 * Stores the clean page text, gzipped, at `pages/<url_hash>.txt.gz` (shared by everyone
 * who saves the same URL). Returns null when R2 isn't configured or the upload fails:
 * a missing page copy never fails the link.
 */
export async function storePageCopy(urlHash: string, text: string) {
  const r2 = getR2()
  if (!r2) return null
  const key = `pages/${urlHash}.txt.gz`
  try {
    const body = await gzipAsync(Buffer.from(text, 'utf8'))
    const res = await r2.client.fetch(`${r2.base}/${key}`, {
      method: 'PUT',
      body,
      headers: { 'content-type': 'text/plain; charset=utf-8', 'content-encoding': 'gzip' },
      // Well inside the job's 5 minutes: a slow upload just means no page copy.
      signal: AbortSignal.timeout(20_000),
    })
    if (!res.ok) throw new Error(`R2 PUT ${res.status}`)
    return { key, bytes: body.byteLength }
  } catch (err) {
    log.error({ err, key }, 'R2 upload failed')
    return null
  }
}
