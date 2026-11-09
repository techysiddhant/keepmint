import { redirect } from 'next/navigation'

/** Old collection address: it now takes the id as ?id= (so it works offline). */
export default async function OldCollectionPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  redirect(`/app/collections/view?id=${encodeURIComponent(id)}`)
}
