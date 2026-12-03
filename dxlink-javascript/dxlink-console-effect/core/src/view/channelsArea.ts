import type { Html } from 'effect/ui/html'
import { Array, String, pipe } from 'effect'

import type { ChannelPlugin } from '../channel/plugin'
import { Button, DIVIDER_CLASS, MUTED_TEXT_CLASS } from '../kit/style'
import { ConsoleMessage } from '../model'

/**
 * Letters whose *name* starts with a vowel sound, so an acronym beginning with one takes
 * "an": an RPC, an FX, an SLA. U is absent — "a U-turn", because its name is "yoo".
 */
const VOWEL_SOUND_LETTERS = 'AEFHILMNORSX'

/**
 * "a" or "an" for a channel label.
 *
 * Pronunciation decides this, not spelling, and the two disagree for exactly the labels this
 * console has: RPC is read "ar-pee-see" and takes "an", while DOM is read as a word and takes
 * "a". So an all-caps label is judged by its first letter's name and anything else by its
 * first letter's sound.
 */
const indefiniteArticle = (label: string): string => {
  const first = String.toUpperCase(label.slice(0, 1))
  const hasVowelSound =
    label === String.toUpperCase(label)
      ? VOWEL_SOUND_LETTERS.includes(first)
      : 'AEIOU'.includes(first)

  return first !== '' && hasVowelSound ? 'an' : 'a'
}

/** "a Feed channel", "an RPC channel", "a Feed, DOM or RPC channel". */
export const formatKindList = (labels: Array.NonEmptyReadonlyArray<string>): string => {
  const last = Array.lastNonEmpty(labels)
  const list = pipe(
    Array.initNonEmpty(labels),
    Array.match({
      onEmpty: () => last,
      onNonEmpty: (leading) => `${Array.join(leading, ', ')} or ${last}`,
    })
  )

  return `${indefiniteArticle(Array.headNonEmpty(labels))} ${list} channel`
}

/**
 * The heading of the channels area and an add-button per offered plugin. The buttons are
 * disabled while the client is not authorized, as through a reconnect: the open cards stay,
 * but a new channel waits.
 */
export const ChannelsToolbar = (
  h: Html.H<ConsoleMessage>,
  offered: ReadonlyArray<ChannelPlugin>,
  isAuthorized: boolean
) =>
  h.div.class('flex flex-wrap items-center gap-2').children(
    h.h2.class('mr-2 text-xl font-bold').children('Channels'),
    Array.map(offered, (plugin) =>
      h.span.key(plugin.kind).children(
        Button(h, {
          label: plugin.label,
          iconPath: plugin.iconPath,
          size: 'Small',
          disabled: !isAuthorized,
          onClick: ConsoleMessage.ClickedAddChannel({ kind: plugin.kind }),
        })
      )
    )
  )

/** What the channels area says while no channel is open. */
export const NoChannels = (h: Html.H<ConsoleMessage>, offered: ReadonlyArray<ChannelPlugin>) =>
  h.div
    .class(
      `flex min-h-40 items-center justify-center rounded-xl border border-dashed p-6 text-center ${DIVIDER_CLASS} ${MUTED_TEXT_CLASS}`
    )
    .children(
      Array.match(
        Array.map(offered, (plugin) => plugin.label),
        {
          onEmpty: () => 'This console is configured with no channel services.',
          onNonEmpty: (labels) =>
            `No channels open. Use the buttons above to open ${formatKindList(labels)}.`,
        }
      )
    )
