import { UiSchema } from 'effect/ui'
import { Html } from 'effect/ui/html'
import { Effect, Option, Schema } from 'effect'

import {
  ChannelCard,
  closeChannelCard,
  isChannelCardOpen,
  openChannelCard,
  toggleChannelCard,
  withChannelErrorList,
} from './channel/card'
import { channelLive } from './channel/live'
import {
  type ChannelConnect,
  ChannelProps,
  ChannelRequestEvents,
  defineChannelPlugin,
  makeChannelConfig,
} from './channel/plugin'
import { ErrorLog, ReportedError, clearErrors, emptyErrorLog, prependError } from './domain/error'
import { ChannelCard as ChannelCardView, RequestForm } from './kit/card'
import { TextField } from './kit/fields'
import { Button } from './kit/style'

/*
 * A channel service with no dxLink behind it: its request is one text field and its channel
 * echoes that text. It stands in for a real plugin wherever the console itself is under test,
 * and shows the whole plugin contract in one file.
 */

export const EchoConfig = Schema.Struct({ text: Schema.String })
export type EchoConfig = typeof EchoConfig.Type

export const EchoConfigCodec = makeChannelConfig(EchoConfig)

export const EchoRequestMessage = UiSchema.TaggedEnum({
  UpdatedText: { value: Schema.String },
  ClickedOpenChannel: {},
  ClickedCancel: {},
})

export const EchoRequest = Html.component({
  name: 'EchoRequest',
  model: Schema.Struct({ text: Schema.String }),
  message: EchoRequestMessage,
  events: ChannelRequestEvents,
}).make({
  init: () => ({ text: '' }),
  update: {
    UpdatedText: ($, { value }) => $.evolve({ text: value }),
    ClickedOpenChannel: ($) =>
      $.emit(
        ChannelRequestEvents.RequestedOpen({
          config: EchoConfigCodec.encode({ text: $.model.text.trim() }),
        })
      ),
    ClickedCancel: ($) => $.emit(ChannelRequestEvents.RequestedCancel()),
  },
  view: (h, model) =>
    RequestForm(h, {
      onOpen: Option.liftPredicate(
        EchoRequestMessage.ClickedOpenChannel(),
        () => model.text.trim() !== ''
      ),
      onCancel: EchoRequestMessage.ClickedCancel(),
      children: [
        TextField(h, {
          id: h.id('text'),
          label: 'Text',
          value: model.text,
          onInput: (value) => EchoRequestMessage.UpdatedText({ value }),
        }),
      ],
    }),
})

export const EchoChannelMessage = UiSchema.TaggedEnum({
  UpdatedText: { value: Schema.String },
  FailedConnector: { error: ReportedError },
  ClickedToggleCard: {},
  ClickedCloseCard: {},
  ClickedClearCardErrors: {},
  RequestedOpenCardErrors: {},
  RequestedCloseCardErrors: {},
})
export type EchoChannelMessage = typeof EchoChannelMessage.Type

export const EchoChannelModel = Schema.Struct({
  text: Schema.String,
  card: ChannelCard,
  errorLog: ErrorLog,
})
export type EchoChannelModel = typeof EchoChannelModel.Type

/** The live side of an echo channel: nothing to open, so it ends at once. */
export const connectEcho: ChannelConnect<EchoChannelModel, EchoChannelMessage> = () => Effect.void

export const ECHO_ICON = 'M4 6h16M4 12h16M4 18h16'

export const EchoChannel = Html.component({
  name: 'EchoChannel',
  props: ChannelProps,
  model: EchoChannelModel,
  message: EchoChannelMessage,
}).make({
  init: ($) => ({
    text: Option.match(EchoConfigCodec.decode($.props.config), {
      onNone: () => '',
      onSome: (config) => config.text,
    }),
    card: openChannelCard(),
    errorLog: emptyErrorLog(),
  }),
  update: {
    UpdatedText: ($, { value }) => $.evolve({ text: value }),
    FailedConnector: ($, { error }) =>
      $.evolve({ card: closeChannelCard, errorLog: (log) => prependError(log, error) }),
    ClickedToggleCard: ($) => $.evolve({ card: toggleChannelCard }),
    ClickedCloseCard: ($) => $.evolve({ card: closeChannelCard }),
    ClickedClearCardErrors: ($) =>
      $.evolve({ card: withChannelErrorList(false), errorLog: clearErrors }),
    RequestedOpenCardErrors: ($) => $.evolve({ card: withChannelErrorList(true) }),
    RequestedCloseCardErrors: ($) => $.evolve({ card: withChannelErrorList(false) }),
  },
  subscriptions: ({ model, props }) => [
    isChannelCardOpen(model.card) &&
      channelLive({
        channelId: props.channelId,
        channel: model,
        connect: connectEcho,
        onDefect: (error) => EchoChannelMessage.FailedConnector({ error }),
      }),
  ],
  view: (h, model) =>
    ChannelCardView(h, {
      channelId: h.props.channelId,
      label: 'Echo',
      iconPath: ECHO_ICON,
      card: model.card,
      summary: {
        subtitle: model.text,
        maybeStatus: Option.none(),
        maybeChannelId: Option.none(),
        parameters: { text: model.text },
        errors: model.errorLog.errors,
      },
      onToggle: EchoChannelMessage.ClickedToggleCard(),
      onClose: EchoChannelMessage.ClickedCloseCard(),
      onClearErrors: EchoChannelMessage.ClickedClearCardErrors(),
      onRequestedOpenErrors: EchoChannelMessage.RequestedOpenCardErrors(),
      onRequestedCloseErrors: EchoChannelMessage.RequestedCloseCardErrors(),
      // A closed card keeps its record, without the controls that act on the channel.
      children: [
        h.p.children(`echo: ${model.text}`),
        isChannelCardOpen(model.card) &&
          Button(h, {
            label: 'Shout',
            onClick: EchoChannelMessage.UpdatedText({ value: model.text.toUpperCase() }),
          }),
      ],
    }),
})

export const echoPlugin = defineChannelPlugin({
  kind: 'echo',
  label: 'Echo',
  iconPath: ECHO_ICON,
  dialogTitle: 'New Echo channel',
  Request: EchoRequest,
  Channel: EchoChannel,
})
