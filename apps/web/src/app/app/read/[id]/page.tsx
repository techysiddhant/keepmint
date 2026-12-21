import { redirect } from 'next/navigation'

/** Old reader address: the reader now takes the id as ?id= (so it works offline). */
export default async function OldReaderPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  redirect(`/app/read?id=${encodeURIComponent(id)}`)
}
