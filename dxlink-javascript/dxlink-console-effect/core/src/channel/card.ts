import { UiSchema } from '@effect/ui'
import { Schema } from 'effect'

/**
 * What the user did with a channel's card, kept in the Channel component's Model and drawn by
 * `Kit.ChannelCard`.
 *
 * Closing is terminal: the card stays as a header-only record and cannot be reopened, so a
 * closed card has no expansion to remember. A collapsed card keeps its body, hidden.
 */
export const ChannelCard = UiSchema.TaggedEnum({
  Open: {
    isExpanded: Schema.Boolean,
    /** Whether the card's error list is open. */
    isErrorListOpen: Schema.Boolean,
  },
  Closed: {},
})
export type ChannelCard = typeof ChannelCard.Type

/** A newly opened card: expanded, its error list closed. */
export const openChannelCard = (): ChannelCard =>
  ChannelCard.Open({ isExpanded: true, isErrorListOpen: false })

/** Collapse an expanded card, expand a collapsed one. A closed card stays closed. */
export const toggleChannelCard = (card: ChannelCard): ChannelCard =>
  ChannelCard.match(card, {
    Open: ({ isExpanded, isErrorListOpen }) =>
      ChannelCard.Open({ isExpanded: !isExpanded, isErrorListOpen }),
    Closed: () => card,
  })

/** Close a card for good. */
export const closeChannelCard = (_card: ChannelCard): ChannelCard => ChannelCard.Closed()

/** Open or close a card's error list. A closed card has none. */
export const withChannelErrorList =
  (isErrorListOpen: boolean) =>
  (card: ChannelCard): ChannelCard =>
    ChannelCard.match(card, {
      Open: ({ isExpanded }) => ChannelCard.Open({ isExpanded, isErrorListOpen }),
      Closed: () => card,
    })

/** Whether a card still stands for a live channel. */
export const isChannelCardOpen = (card: ChannelCard): boolean => card._tag === 'Open'
