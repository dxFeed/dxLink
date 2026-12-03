import { UiStruct } from 'effect/ui'
import { Option } from 'effect'

import { DXLinkChannelState } from '@dxfeed/dxlink-api'
import {
  type ChannelProps,
  type ReportedError,
  emptyErrorLog,
  openChannelCard,
  prependError,
} from '@dxfeed/dxlink-console-effect-core'

import { DomConfigCodec } from '../codec'
import { type Config, Ladder } from '../domain'
import type { DomChannelMessage } from './message'
import { type AcceptForm, type DomChannelModel, Lifecycle, type Opened } from './model'

type SucceededOpen = Extract<DomChannelMessage, { _tag: 'SucceededOpenDomChannel' }>

/**
 * A channel starts out opening: its live side runs for as long as the card is open, and the
 * result of that arrives as a message. A config that cannot be read reaches the live side as
 * `None`, which reports it as a failed open.
 */
export const initDomChannel = (props: ChannelProps): DomChannelModel => ({
  maybeConfig: DomConfigCodec.decode(props.config),
  lifecycle: Lifecycle.Opening(),
  card: openChannelCard(),
  errorLog: emptyErrorLog(),
})

/**
 * The order fields start at what the server returns today, so the request starts from
 * reality. Any other field can be typed in — the server decides, and what it applied is
 * shown beside what was asked.
 */
export const INITIAL_ACCEPT_FORM: AcceptForm = {
  aggregationPeriod: '',
  depthLimit: '',
  orderFields: 'price, size',
}

/** Change what an opened channel holds. In every other state the lifecycle stays as it is. */
export const modifyOpened =
  (modify: (opened: Opened) => Opened) =>
  (lifecycle: Lifecycle): Lifecycle =>
    lifecycle._tag === 'Opened' ? modify(lifecycle) : lifecycle

export const modifyAcceptForm = (modify: (acceptForm: AcceptForm) => AcceptForm) =>
  modifyOpened((opened) => UiStruct.evolve(opened, { acceptForm: modify }))

export const logError =
  (error: ReportedError) =>
  (errorLog: DomChannelModel['errorLog']): DomChannelModel['errorLog'] =>
    prependError(errorLog, error)

/** An opening channel opens with what the server answered, unless it is already closed. */
export const openedWith =
  ({ protocolChannelId, parameters, channelState, applied }: SucceededOpen) =>
  (lifecycle: Lifecycle): Lifecycle =>
    lifecycle._tag !== 'Opening'
      ? lifecycle
      : channelState === DXLinkChannelState.CLOSED
        ? Lifecycle.Closed({
            maybeProtocolChannelId: Option.some(protocolChannelId),
            maybeSnapshot: Option.none(),
          })
        : Lifecycle.Opened({
            protocolChannelId,
            parameters,
            channelState,
            applied,
            maybeSnapshot: Option.none(),
            acceptForm: INITIAL_ACCEPT_FORM,
            isConfigurationOpen: false,
          })

/** An opening channel that could not open has failed; any other state stays. */
export const failedToOpen = (lifecycle: Lifecycle): Lifecycle =>
  lifecycle._tag === 'Opening' ? Lifecycle.FailedToOpen() : lifecycle

/**
 * The protocol state of an opened channel follows the client. A protocol closure ends the
 * channel and keeps its last book readable.
 */
export const withChannelState =
  (channelState: DXLinkChannelState) =>
  (lifecycle: Lifecycle): Lifecycle =>
    lifecycle._tag !== 'Opened'
      ? lifecycle
      : channelState === DXLinkChannelState.CLOSED
        ? Lifecycle.Closed({
            maybeProtocolChannelId: Option.some(lifecycle.protocolChannelId),
            maybeSnapshot: lifecycle.maybeSnapshot,
          })
        : UiStruct.evolve(lifecycle, { channelState })

/**
 * The channel as it reads once its card is closed. What stays is the record of the channel:
 * its protocol channel id, and the last book it received.
 */
export const closeLifecycle = (lifecycle: Lifecycle): Lifecycle =>
  Lifecycle.Closed({
    maybeSnapshot: Lifecycle.match(lifecycle, {
      Opening: () => Option.none(),
      Opened: ({ maybeSnapshot }) => maybeSnapshot,
      FailedToOpen: () => Option.none(),
      Closed: ({ maybeSnapshot }) => maybeSnapshot,
    }),
    maybeProtocolChannelId: Lifecycle.match(lifecycle, {
      Opening: () => Option.none(),
      Opened: ({ protocolChannelId }) => Option.some(protocolChannelId),
      FailedToOpen: () => Option.none(),
      Closed: ({ maybeProtocolChannelId }) => maybeProtocolChannelId,
    }),
  })

/** Whether the channel still asks for a live protocol channel. */
export const needsConnection = (lifecycle: Lifecycle): boolean =>
  lifecycle._tag === 'Opening' || lifecycle._tag === 'Opened'

/**
 * What applying the typed configuration asks the server for.
 *
 * NOTE: any field name is let through, deliberately. The server decides what it returns and
 * may honour none of it — which is the point of asking from a debug console.
 */
export const toConfigureArgs = (acceptForm: AcceptForm) => ({
  maybeAggregationPeriod: Ladder.parseOptionalNumber(acceptForm.aggregationPeriod),
  maybeDepthLimit: Ladder.parseOptionalNumber(acceptForm.depthLimit),
  maybeOrderFields:
    acceptForm.orderFields.trim() === ''
      ? Option.none()
      : Option.some(Ladder.parseList(acceptForm.orderFields)),
})

/** The symbol of the card's subtitle; a dash when it is blank or unreadable. */
export const symbolOf = (maybeConfig: Option.Option<Config.DomConfig>): string =>
  Option.match(
    Option.filter(maybeConfig, (config) => config.symbol !== ''),
    { onNone: () => '—', onSome: (config) => config.symbol }
  )
