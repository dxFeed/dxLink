import { Component, UiStruct } from '@effect/ui'
import { Html } from '@effect/ui/html'
import { Layer, Option } from 'effect'

import {
  ChannelProps,
  Kit,
  channelLive,
  clearErrors,
  prependError,
  toggleChannelCard,
  withChannelErrorList,
} from '@dxfeed/dxlink-console-foldkit-core'

import { RpcConfigCodec, Validation } from '../request/model'
import { type RegistryStore, RpcHandles, RpcRegistry } from '../service'
import { SendRequest, ValidateSendRequest } from './command'
import { connect } from './connect'
import { RpcChannelMessage } from './message'
import { RpcChannelModel, canSend, isClosed, needsConnection, openingModel } from './model'
import {
  close,
  end,
  fail,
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

/**
 * The channel when its config cannot be decoded: the console shows a failed card for it,
 * since there is no call to describe.
 */
export class UndecodableRpcConfig extends Error {
  constructor() {
    super('The RPC channel was opened with a config it cannot read.')
  }
}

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
  init: ($) =>
    Option.match(RpcConfigCodec.decode($.props.config), {
      onNone: () => {
        throw new UndecodableRpcConfig()
      },
      onSome: openingModel,
    }),
  update: {
    SucceededOpenCall: ($, { sent }) => {
      if (isClosed($.model)) {
        return $.model
      }
      const opened = open($.model, sent)

      return opened.callState === 'Active' && opened.config.isBidirectional
        ? $.set(awaitingSendVerdict(opened)).run(
            ValidateSendRequest.make({ channelId: $.props.channelId, json: opened.sendJson })
          )
        : opened
    },
    FailedOpenCall: ($, { error }) => (isClosed($.model) ? $.model : fail($.model, error)),
    ReceivedResponses: ($, { responses }) =>
      isClosed($.model) ? $.model : recordResponses($.model, responses),
    EndedCall: ($) => end($.model),
    FailedCall: ($, { error }) => (isClosed($.model) ? $.model : fail($.model, error)),
    FailedChannelConnector: ($, { error }) =>
      close(UiStruct.evolve($.model, { errorLog: (log) => prependError(log, error) })),
    // NOTE: a request can be drafted while the call is opening, but only an open call has
    // a method to check it against; SucceededOpenCall asks for the verdict then.
    UpdatedSendJson: ($, { value }) => {
      if ($.model.callState === 'Active') {
        return $.evolve({ sendJson: value, sendValidation: Validation.Pending() }).run(
          ValidateSendRequest.make({ channelId: $.props.channelId, json: value })
        )
      }

      return $.model.callState === 'Opening'
        ? $.evolve({ sendJson: value, sendValidation: Validation.Pending() })
        : $.model
    },
    SucceededValidateSendRequest: ($, { json, maybeError }) =>
      isClosed($.model) ? $.model : withSendVerdict($.model, json, maybeError),
    // NOTE: a call the Model holds as active but the handles do not have is gone, so it
    // is reported and ended rather than left looking sendable.
    FailedValidateSendRequest: ($, { error }) =>
      $.model.callState === 'Active' ? fail($.model, error) : $.model,
    ClickedSend: ($) =>
      canSend($.model)
        ? $.run(SendRequest.make({ channelId: $.props.channelId, json: $.model.sendJson }))
        : $.model,
    SucceededSendRequest: ($, { sent }) =>
      isClosed($.model) ? $.model : recordRequest($.model, sent),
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
    model.card._tag === 'Open' &&
      needsConnection(model) &&
      channelLive({
        channelId: props.channelId,
        channel: { channelId: props.channelId, config: model.config },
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
      children: [ChannelBody(h, model)],
    }),
})

/** The RPC channel with its Commands and live-call handles, over the plugin's registry store. */
export const makeRpcChannel = (store: RegistryStore) =>
  RpcChannelNoDeps.pipe(
    Component.provide(
      Layer.mergeAll(ValidateSendRequest.layer, SendRequest.layer).pipe(
        Layer.provideMerge(Layer.mergeAll(RpcHandles.layer, RpcRegistry.layerOf(store)))
      )
    )
  )
