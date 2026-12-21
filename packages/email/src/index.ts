import { render, toPlainText } from '@react-email/render'
import { ActionEmail } from './action-email'

export { EmailLayout } from './layout'

export type RenderedEmail = { subject: string; html: string; text: string }

const firstName = (name: string) => name.trim().split(/\s+/)[0] || 'there'

async function build(subject: string, node: React.ReactElement): Promise<RenderedEmail> {
  const html = await render(node)
  return { subject, html, text: toPlainText(html) }
}

export function verifyEmail(p: { appUrl: string; name: string; email: string; url: string }) {
  return build(
    'Verify your email for Keepmint',
    ActionEmail({
      appUrl: p.appUrl,
      preview: 'One tap and your account is confirmed.',
      heading: 'Confirm it’s you',
      greeting: `Hi ${firstName(p.name)},`,
      body: `Thanks for joining the Keepmint beta. Tap the button below to verify ${p.email} and finish setting up your account.`,
      cta: 'Verify my email',
      url: p.url,
      expiry: 'This link works for 24 hours. After that, you can request a new one from the app.',
      ignore: 'Didn’t sign up for Keepmint? You can ignore this email. No account will be created.',
    }),
  )
}

/** Step 1 of changing the login email: the current address approves the change. */
export function approveEmailChangeEmail(p: {
  appUrl: string
  name: string
  email: string
  newEmail: string
  url: string
}) {
  return build(
    'Approve your new Keepmint email',
    ActionEmail({
      appUrl: p.appUrl,
      preview: `Someone asked to move your account to ${p.newEmail}.`,
      heading: 'Change your login email?',
      greeting: `Hi ${firstName(p.name)},`,
      body: `We got a request to change the email for your Keepmint account from ${p.email} to ${p.newEmail}. If that was you, tap the button. We’ll then send a link to ${p.newEmail} to confirm it.`,
      cta: 'Yes, change my email',
      url: p.url,
      expiry: 'This link works for 24 hours.',
      ignore:
        'Didn’t ask for this? Ignore this email and your login stays the same, then change your password in Settings → Account.',
    }),
  )
}

/** Step 2 of changing the login email: the new address confirms it's real. */
export function confirmNewEmailEmail(p: {
  appUrl: string
  name: string
  newEmail: string
  url: string
}) {
  return build(
    'Confirm your new Keepmint email',
    ActionEmail({
      appUrl: p.appUrl,
      preview: 'One tap and this becomes your login email.',
      heading: 'Confirm your new email',
      greeting: `Hi ${firstName(p.name)},`,
      body: `Tap the button to make ${p.newEmail} the login email for your Keepmint account.`,
      cta: 'Confirm my new email',
      url: p.url,
      expiry: 'This link works for 24 hours.',
      ignore: 'Didn’t ask for this? You can ignore this email. Nothing will change.',
    }),
  )
}

export function resetPasswordEmail(p: {
  appUrl: string
  name: string
  email: string
  url: string
}) {
  return build(
    'Reset your Keepmint password',
    ActionEmail({
      appUrl: p.appUrl,
      preview: 'Your reset link is inside. It expires in 30 minutes.',
      heading: 'Reset your password',
      greeting: `Hi ${firstName(p.name)},`,
      body: `We got a request to reset the password for ${p.email}. Tap the button to choose a new one.`,
      cta: 'Choose a new password',
      url: p.url,
      expiry: 'This link works for 30 minutes and can only be used once.',
      ignore:
        'Didn’t ask for this? Ignore this email and your password stays the same. Nobody can change it without this link.',
    }),
  )
}

/** An admin approved the user's request to import bookmarks. */
export function importApprovedEmail(p: { appUrl: string; name: string; aiSorts: number }) {
  return build(
    'Import is unlocked in Keepmint',
    ActionEmail({
      appUrl: p.appUrl,
      preview: 'Bring your browser bookmarks over in one go.',
      heading: 'Import is unlocked',
      greeting: `Hi ${firstName(p.name)},`,
      body: `Good news: you can now import your browser bookmarks into Keepmint. Export them from Chrome, Firefox, Safari or Edge as an .html file, then open Settings → Import & export.`,
      cta: 'Import my bookmarks',
      url: `${p.appUrl}/app/settings?section=data`,
      expiry: `Your import includes ${p.aiSorts.toLocaleString('en-US')} AI sorts, on top of your daily ones. Every link is saved; AI summarises and sorts the first ${p.aiSorts.toLocaleString('en-US')}.`,
      ignore: 'Your bookmarks file is read on your device and never uploaded.',
    }),
  )
}

/** An admin turned down the user's request to import bookmarks. */
export function importDeniedEmail(p: { appUrl: string; name: string; note: string | null }) {
  return build(
    'About your Keepmint import request',
    ActionEmail({
      appUrl: p.appUrl,
      preview: 'Not this time, but you can keep saving links as usual.',
      heading: 'Not this time',
      greeting: `Hi ${firstName(p.name)},`,
      body: `Thanks for asking to import your bookmarks. We can’t open importing for your account just yet.${p.note ? ` A note from the team: “${p.note}”` : ''}`,
      cta: 'Open Keepmint',
      url: `${p.appUrl}/app`,
      expiry:
        'Everything else works as usual, and you can ask again later from Settings → Import & export.',
      ignore: 'Questions? Just reply to this email.',
    }),
  )
}

/** An admin let a waiting account in (sent to many at once, so no name). */
export function signupApprovedEmail(p: { appUrl: string }) {
  return build(
    'You’re in: your Keepmint account is ready',
    ActionEmail({
      appUrl: p.appUrl,
      preview: 'Your spot in the Keepmint beta is open. Log in to start saving.',
      heading: 'You’re in',
      greeting: 'Hi there,',
      body: 'Thanks for waiting. Your Keepmint account is approved: log in with the email and password you signed up with, and start saving links. AI reads, summarises and sorts each one, and your library works offline.',
      cta: 'Log in to Keepmint',
      url: `${p.appUrl}/login`,
      expiry: 'Forgot your password? Use “Forgot password” on the log-in page.',
      ignore: 'Didn’t sign up for Keepmint? You can ignore this email.',
    }),
  )
}
