import { getAppSettings, signupPlacesUsed } from '@keepmint/db'
import type { Metadata } from 'next'
import { AuthForm } from '@/components/auth/auth-form'
import { getDb } from '@/lib/db'
import { redirectIfSignedIn } from '@/lib/session'

export const metadata: Metadata = { title: 'Sign up' }

export default async function SignupPage() {
  await redirectIfSignedIn()
  const db = getDb()
  const [{ signupLimit }, used] = await Promise.all([getAppSettings(db), signupPlacesUsed(db)])
  return <AuthForm mode="signup" full={used >= signupLimit} />
}
