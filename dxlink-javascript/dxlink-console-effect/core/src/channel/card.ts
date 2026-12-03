import { UiSchema } from 'effect/ui'
import { Schema } from 'effect'

const CardView = {
  isExpanded: Schema.Boolean,
  /** Whether the card's error list is open. */
  isErrorListOpen: Schema.Boolean,
}

/**
 * What the user did with a channel's card, kept in the Channel component's Model and drawn by
 * `Kit.ChannelCard`.
 *
 * Closing is terminal: the card stays as a read-only record of the channel and cannot be
 * reopened, and the live work stops, because a Channel lists its `channelLive` only while its
 * card is `Open`. A closed card still collapses and expands, and its error list still opens
 * and clears: both are views of the record. A collapsed card keeps its body, hidden.
 */
export const ChannelCard = UiSchema.TaggedEnum({
  Open: CardView,
  Closed: CardView,
})
export type ChannelCard = typeof ChannelCard.Type

/** A newly opened card: expanded, its error list closed. */
export const openChannelCard = (): ChannelCard =>
  ChannelCard.Open({ isExpanded: true, isErrorListOpen: false })

/** Collapse an expanded card, expand a collapsed one, whether it is open or closed. */
export const toggleChannelCard = (card: ChannelCard): ChannelCard =>
  ChannelCard.match(card, {
    Open: ({ isExpanded, isErrorListOpen }) =>
      ChannelCard.Open({ isExpanded: !isExpanded, isErrorListOpen }),
    Closed: ({ isExpanded, isErrorListOpen }) =>
      ChannelCard.Closed({ isExpanded: !isExpanded, isErrorListOpen }),
  })

/** Close a card for good. It keeps how it was shown: expanded or not, its error list open or not. */
export const closeChannelCard = (card: ChannelCard): ChannelCard =>
  ChannelCard.Closed({ isExpanded: card.isExpanded, isErrorListOpen: card.isErrorListOpen })

/** Open or close a card's error list, whether the card is open or closed. */
export const withChannelErrorList =
  (isErrorListOpen: boolean) =>
  (card: ChannelCard): ChannelCard =>
    ChannelCard.match(card, {
      Open: ({ isExpanded }) => ChannelCard.Open({ isExpanded, isErrorListOpen }),
      Closed: ({ isExpanded }) => ChannelCard.Closed({ isExpanded, isErrorListOpen }),
    })

/** Whether a card still stands for a live channel. A closed card is a record only. */
export const isChannelCardOpen = (card: ChannelCard): boolean => card._tag === 'Open'
