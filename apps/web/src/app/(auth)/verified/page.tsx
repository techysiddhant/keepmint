import { ArrowRightIcon, CheckIcon, HourglassIcon } from 'lucide-react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { SuccessCard } from '@/components/auth/auth-ui'
import { ExpiredLink } from '@/components/auth/expired-link'

type Props = { searchParams: Promise<{ error?: string; waitlist?: string }> }

export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  const sp = await searchParams
  return {
    title: sp.error ? 'Link expired' : sp.waitlist ? 'You’re on the waitlist' : 'Email verified',
  }
}

// Better Auth sends the verification link here, with ?error=… when the token is bad or old.
export default async function VerifiedPage({ searchParams }: Props) {
  const { error, waitlist } = await searchParams
  if (error) return <ExpiredLink kind="verify" />
  if (waitlist) {
    return (
      <SuccessCard
        icon={<HourglassIcon className="size-8" aria-hidden />}
        title="You’re on the waitlist"
      >
        <p>
          Your email is verified. The beta is full right now, so your account is waiting for
          approval. We’ll email you as soon as you’re in, and then you can log in.
        </p>
        <Link
          href="/"
          className="mt-1 inline-flex items-center gap-2.5 self-start rounded-[14px] border-2 border-sticker-ink bg-white px-5 py-3.5 font-bold text-sticker-ink shadow-[4px_4px_0_#111]"
        >
          Back to Keepmint <ArrowRightIcon className="size-4.5" aria-hidden />
        </Link>
      </SuccessCard>
    )
  }
  return (
    <SuccessCard icon={<CheckIcon className="size-8" aria-hidden />} title="Email verified!">
      <p>Thanks for confirming. Your account is all set.</p>
      <Link
        href="/app"
        className="mt-1 inline-flex items-center gap-2.5 self-start rounded-[14px] border-2 border-sticker-ink bg-white px-5 py-3.5 font-bold shadow-[4px_4px_0_#111]"
      >
        Open my library <ArrowRightIcon className="size-4.5" aria-hidden />
      </Link>
    </SuccessCard>
  )
}
