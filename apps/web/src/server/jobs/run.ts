import 'server-only'
import { fillCollection } from './fill-collection'
import { importCheckIn } from './process-import'
import { processLink } from './process-link'
import type { JobMessage } from './queue'

/** Runs one background job. Throwing makes QStash retry it later. */
export async function runJob(message: JobMessage) {
  switch (message.job) {
    case 'process-link':
      return processLink(message.linkId)
    case 'fill-collection':
      return fillCollection(message.collectionId)
    case 'process-import':
      return importCheckIn(message.importJobId)
  }
}
