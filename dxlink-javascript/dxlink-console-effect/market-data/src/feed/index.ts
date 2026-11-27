/**
 * The FEED channel service: subscriptions with a live events table, and a candle chart.
 *
 * A host registers `feedChannelPlugin`. Its Channel component provides its own Layers — its
 * Commands and the handles of the session's connected feeds — so the host provides nothing
 * beyond the console's own.
 */
export { feedChannelPlugin } from './plugin'
export type { FeedConfig, FeedView } from './domain/feed'
