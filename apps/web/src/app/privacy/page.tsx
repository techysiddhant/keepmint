import type { Metadata } from 'next'
import { LegalPage } from '@/components/legal/legal-page'

export const metadata: Metadata = { title: 'Privacy Policy' }

export default function PrivacyPage() {
  return (
    <LegalPage title="Privacy Policy">
      <section>
        <p>
          Keepmint is a bookmark manager in beta at keepmint.store. This page explains what we
          collect, why, who helps us process it, how long we keep it, and the choices you have.
          Questions or complaints about your data:{' '}
          <a href="mailto:hello@keepmint.store">hello@keepmint.store</a>.
        </p>
      </section>
      <section>
        <h2>What we collect</h2>
        <ul>
          <li>
            Account details: your name, email address and a hashed password (we never see the
            password itself).
          </li>
          <li>
            What you save: links, the notes and tags you add, your collections and reading progress.
          </li>
          <li>
            What we make from it: summaries, tags and a readable text copy of each page you save.
          </li>
          <li>
            Usage needed to run the service: how many AI sorts you used today, sign-in sessions and
            devices.
          </li>
          <li>Error reports when something breaks, so we can fix it.</li>
          <li>
            If you ask to import bookmarks: your request and any message you add. Your bookmarks
            file is read on your device and never uploaded; we receive the links with their titles,
            folder names and dates, plus the file’s name and the browser you picked, and save the
            links like any other.
          </li>
          <li>
            If the beta is full when you sign up: that you’re on the waitlist, and when an admin
            approved your account.
          </li>
          <li>
            A record of your consent: when you agreed to these terms, which version, and the IP
            address and browser you used, so we can show your consent was given.
          </li>
        </ul>
      </section>
      <section>
        <h2>How we use it</h2>
        <ul>
          <li>
            To run Keepmint: save, summarise, sort, sync and search your library across your
            devices.
          </li>
          <li>
            To send account emails, such as verifying your address or resetting your password.
          </li>
          <li>To keep the service safe and fair, including the daily AI limit during the beta.</li>
          <li>
            A small team of admins can see account details (name, email, sign-up date) and usage
            numbers (how many links and AI sorts) to run the beta, answer import requests and help
            when something goes wrong. They don’t browse what you’ve saved.
          </li>
        </ul>
        <p className="mt-3">We don’t sell your data and we don’t use it for advertising.</p>
      </section>
      <section>
        <h2>Who helps us</h2>
        <ul>
          <li>
            Anthropic (Claude API) reads the text of pages you save to write summaries and tags,
            including imported links (sent in batches). It doesn’t use this data to train its
            models.
          </li>
          <li>Neon hosts our database, and Cloudflare R2 stores readable page copies.</li>
          <li>Vercel and Railway run the app and the background service.</li>
          <li>
            Resend delivers account emails. Sentry receives error reports, without your saved
            content.
          </li>
        </ul>
        <p className="mt-3">
          These providers may store and process data outside India, under their own security and
          privacy commitments.
        </p>
      </section>
      <section>
        <h2>On your device</h2>
        <p>
          To work offline, Keepmint keeps a copy of your library on each device you use it on. You
          can clear the saved page copies from Settings; logging out removes your library from that
          device.
        </p>
      </section>
      <section>
        <h2>How long we keep it</h2>
        <p>
          We don’t delete data on a timer. Your library, notes and usage stay while your account is
          open. When you delete a link or collection, it’s hidden at once and kept so you can undo
          it. A closed account is kept (deactivated) so it can be restored if you ask, until you ask
          us to erase it. The record of your consent is kept permanently, as proof.
        </p>
      </section>
      <section>
        <h2>Your choices</h2>
        <ul>
          <li>
            Export your links, notes, tags and collections at any time from Settings → Import &amp;
            export.
          </li>
          <li>
            Close your account. It’s deactivated straight away and you’re signed out everywhere. We
            keep your data so the account can be restored if you ask. Close it from Settings →
            Account, or email us.
          </li>
          <li>
            Ask us to erase your data. We’ll remove it, except the record of your consent, which we
            keep to show that consent was given.
          </li>
          <li>Email us to ask what we hold about you or to correct it.</li>
        </ul>
      </section>
      <section>
        <h2>Changes</h2>
        <p>
          If we change this policy in a way that matters, we’ll email you before it takes effect.
        </p>
      </section>
    </LegalPage>
  )
}
