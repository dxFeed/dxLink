import { Option } from 'effect'

import type { ClientParams, ConnectionForm } from '../model'

/**
 * The longest keepalive, in whole seconds, a timer can wait: browsers run a longer delay than
 * 2^31 - 1 ms at once, which would turn the client's keepalive into a busy loop.
 */
export const MAX_KEEPALIVE_SECONDS = Math.floor((2 ** 31 - 1) / 1000)

/** The connection form's keepalive drafts, which must each hold a number of seconds. */
export type KeepaliveField = 'keepaliveInterval' | 'keepaliveTimeout' | 'acceptKeepalive'

/**
 * What is wrong with a keepalive draft, `None` when it is a usable number of seconds.
 *
 * The fields keep digits only, so a draft is empty or a whole number; an empty draft would read
 * as `Number('') === 0`, and a zero interval would schedule the client's keepalive at once,
 * over and over.
 */
export const keepaliveError = (draft: string): Option.Option<string> => {
  if (draft.trim() === '') {
    return Option.some('Enter a number of seconds.')
  }
  const seconds = Number(draft)

  return Number.isInteger(seconds) && seconds >= 1 && seconds <= MAX_KEEPALIVE_SECONDS
    ? Option.none()
    : Option.some(`Enter a number of seconds from 1 to ${MAX_KEEPALIVE_SECONDS}.`)
}

/** The error of each keepalive draft, as the form shows it under the field. */
export const connectionFormErrors = (
  form: ConnectionForm
): Readonly<Record<KeepaliveField, Option.Option<string>>> => ({
  keepaliveInterval: keepaliveError(form.keepaliveInterval),
  keepaliveTimeout: keepaliveError(form.keepaliveTimeout),
  acceptKeepalive: keepaliveError(form.acceptKeepalive),
})

/** The parameters a client is built from, or `None` while a keepalive draft is not usable. */
export const toClientParams = (form: ConnectionForm): Option.Option<ClientParams> => {
  const errors = connectionFormErrors(form)

  return Option.isSome(errors.keepaliveInterval) ||
    Option.isSome(errors.keepaliveTimeout) ||
    Option.isSome(errors.acceptKeepalive)
    ? Option.none()
    : Option.some({
        url: form.url.trim(),
        keepaliveInterval: Number(form.keepaliveInterval),
        keepaliveTimeout: Number(form.keepaliveTimeout),
        acceptKeepaliveTimeout: Number(form.acceptKeepalive),
      })
}
