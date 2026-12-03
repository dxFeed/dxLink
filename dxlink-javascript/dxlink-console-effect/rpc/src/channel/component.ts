import { Component, UiStruct } from 'effect/ui'
import { Html } from 'effect/ui/html'
import { Layer } from 'effect'

import {
  ChannelProps,
  Kit,
  channelLive,
  clearErrors,
  isChannelCardOpen,
  prependError,
  toggleChannelCard,
  withChannelErrorList,
} from '@dxfeed/dxlink-console-effect-core'

import { RpcConfigCodec, Validation } from '../request/model'
import { type RegistryStore, RpcHandle, RpcRegistry } from '../service'
import { SendRequest, ValidateSendRequest } from './command'
import { connect } from './connect'
import { RpcChannelMessage } from './message'
import {
  RpcChannelModel,
  canSend,
  isBidirectional,
  isClosed,
  needsConnection,
  openingModel,
} from './model'
import {
  close,
  end,
  fail,
  markSent,
  open,
  recordRequest,
  recordResponses,
  summarize,
  withSendVerdict,
} from './update'
import { ChannelBody } from './view'

export const RPC_LABEL = 'RPC'

export const ICON_SWAP_HORIZONTAL =
  'M7.5 21 3 16.5m0 0L7.5 12M3 16.5h13.5m0-13.5L21 7.5m0 0L16.5 12M21 7.5H7.5'

const RpcChannelDef = Html.component({
  name: 'RpcChannel',
  props: ChannelProps,
  model: RpcChannelModel,
  message: RpcChannelMessage,
})

/** The next request of a bidirectional call, unchecked until its verdict arrives. */
const awaitingSendVerdict = (model: RpcChannelModel): RpcChannelModel =>
  UiStruct.evolve(model, { sendValidation: Validation.Pending() })

/**
 * One RPC call, as a card: the method it calls, what was sent and received, and for a
 * bidirectional method a box to send more. Without its Layers, for a test that provides its
 * own.
 */
export const RpcChannelNoDeps = RpcChannelDef.make({
  init: ($) => openingModel(RpcConfigCodec.decode($.props.config)),
  update: {
    SucceededOpenCall: ($, { submitted }) => {
      if (isClosed($.model)) {
        return $.model
      }
      const opened = open($.model, submitted)

      return opened.callState === 'Active' && isBidirectional(opened)
        ? $.set(awaitingSendVerdict(opened)).run(
            ValidateSendRequest.make({ json: opened.sendJson })
          )
        : opened
    },
    FailedOpenCall: ($, { error }) => (isClosed($.model) ? $.model : fail($.model, error)),
    SentRequests: ($, { throughSeq }) =>
      isClosed($.model) ? $.model : markSent($.model, throughSeq),
    ReceivedResponses: ($, { responses }) =>
      isClosed($.model) ? $.model : recordResponses($.model, responses),
    EndedCall: ($) => (isClosed($.model) ? $.model : end($.model)),
    FailedCall: ($, { error }) => (isClosed($.model) ? $.model : fail($.model, error)),
    FailedChannelConnector: ($, { error }) =>
      close(UiStruct.evolve($.model, { errorLog: (log) => prependError(log, error) })),
    // NOTE: a request can be drafted while the call is opening, but only an open call has
    // a method to check it against; SucceededOpenCall asks for the verdict then.
    UpdatedSendJson: ($, { value }) => {
      if ($.model.callState === 'Active') {
        return $.evolve({ sendJson: value, sendValidation: Validation.Pending() }).run(
          ValidateSendRequest.make({ json: value })
        )
      }

      return $.model.callState === 'Opening'
        ? $.evolve({ sendJson: value, sendValidation: Validation.Pending() })
        : $.model
    },
    SucceededValidateSendRequest: ($, { json, maybeError }) =>
      isClosed($.model) ? $.model : withSendVerdict($.model, json, maybeError),
    // NOTE: a call the Model holds as active but the card's slot does not have is gone, so
    // it is reported and ended rather than left looking sendable.
    FailedValidateSendRequest: ($, { error }) =>
      $.model.callState === 'Active' ? fail($.model, error) : $.model,
    ClickedSend: ($) =>
      canSend($.model) ? $.run(SendRequest.make({ json: $.model.sendJson })) : $.model,
    SucceededSendRequest: ($, { submitted, seq, isOnWire }) =>
      isClosed($.model) ? $.model : recordRequest($.model, submitted, seq, isOnWire),
    // NOTE: a request the channel rejects is reported on the card and ends the call, so a
    // typo in the editor cannot take anything else down.
    FailedSendRequest: ($, { error }) => (isClosed($.model) ? $.model : fail($.model, error)),
    ClickedToggleCard: ($) => $.evolve({ card: toggleChannelCard }),
    ClickedCloseCard: ($) => close($.model),
    ClickedClearCardErrors: ($) =>
      $.evolve({ card: withChannelErrorList(false), errorLog: clearErrors }),
    RequestedOpenCardErrors: ($) => $.evolve({ card: withChannelErrorList(true) }),
    RequestedCloseCardErrors: ($) => $.evolve({ card: withChannelErrorList(false) }),
  },
  subscriptions: ({ model, props }) => [
    isChannelCardOpen(model.card) &&
      needsConnection(model) &&
      channelLive({
        channelId: props.channelId,
        channel: { maybeConfig: model.maybeConfig },
        connect,
        onDefect: (error) => RpcChannelMessage.FailedChannelConnector({ error }),
      }),
  ],
  view: (h, model) =>
    Kit.ChannelCard(h, {
      channelId: h.props.channelId,
      label: RPC_LABEL,
      iconPath: ICON_SWAP_HORIZONTAL,
      card: model.card,
      summary: summarize(model),
      onToggle: RpcChannelMessage.ClickedToggleCard(),
      onClose: RpcChannelMessage.ClickedCloseCard(),
      onClearErrors: RpcChannelMessage.ClickedClearCardErrors(),
      onRequestedOpenErrors: RpcChannelMessage.RequestedOpenCardErrors(),
      onRequestedCloseErrors: RpcChannelMessage.RequestedCloseCardErrors(),
      // NOTE: a closed card draws the same body as a record: what was exchanged, with no
      // send box.
      children: [ChannelBody(h, model)],
    }),
})

/**
 * The RPC channel over the plugin's registry store, which every card shares. Each card builds
 * its own call slot and the Commands that read it — `{ local: true }`, one instance per card,
 * released when it unmounts — so a Command acts on the call of the card that issued it.
 */
export const makeRpcChannel = (store: RegistryStore) =>
  RpcChannelNoDeps.pipe(
    Component.provide(
      Layer.mergeAll(ValidateSendRequest.layer, SendRequest.layer).pipe(
        Layer.provideMerge(RpcHandle.layer)
      ),
      { local: true }
    ),
    Component.provide(RpcRegistry.layerOf(store))
  )
