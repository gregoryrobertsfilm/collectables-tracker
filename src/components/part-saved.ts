/**
 * The words for a save made of two steps when the first step worked and the second did
 * not. `lead` says which part was saved ("Your other changes were saved, but the signature
 * was not."); `message` is why the second step failed, as the app words any failed save.
 *
 * Those messages are written for a save where nothing happened, so many of them end in
 * "Nothing was changed." After a half save that is not true, and it is taken out. With no
 * lead (nothing was saved before the failure) the message is given back as it is.
 *
 * `retry` is a closing line such as "Tap Save to try again." It is left off when the
 * database answered and refused (trying again would fail again) and when the message
 * already ends by saying to try again.
 */
export function partSavedMessage(lead: string, message: string, retry = ''): string {
  if (lead === '') return message
  const refused = /Nothing was changed\.|nothing was saved\./.test(message)
  const detail = message
    .replace(/\s*Nothing was changed\./, '')
    .replace(/, so nothing was saved\./, '.')
    .trim()
  const saysRetry = /(try again|trying again|retry)\.$/i.test(detail)
  const tail = retry !== '' && !refused && !saysRetry ? ` ${retry}` : ''
  return `${lead} ${detail}${tail}`.replace(/\s+/g, ' ').trim()
}
