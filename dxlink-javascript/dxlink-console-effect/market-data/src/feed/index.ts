/**
 * The FEED channel service: subscriptions with a live events table, and a candle chart.
 *
 * A host registers `feedChannelPlugin`. Its Channel component provides its own Layers — its
 * Commands and, for each card, the live handle they act on — so the host provides nothing
 * beyond the console's own.
 */
export { feedChannelPlugin } from './plugin'
export type { FeedConfig, FeedView } from './domain/feed'
