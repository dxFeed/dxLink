import { Component, UiStruct } from 'effect/ui'
import { Html } from 'effect/ui/html'
import { Layer, Option } from 'effect'

import {
  ChannelProps,
  Kit,
  channelLive,
  clearErrors,
  closeChannelCard,
  isChannelCardOpen,
  toggleChannelCard,
  withChannelErrorList,
} from '@dxfeed/dxlink-console-effect-core'

import { DomHandle } from '../service'
import { ConfigureDomChannel } from './command'
import { connect } from './connect'
import { DomChannelMessage } from './message'
import { DomChannelModel } from './model'
import { summarize } from './summary'
import {
  closeLifecycle,
  failedToOpen,
  initDomChannel,
  logError,
  modifyAcceptForm,
  modifyOpened,
  needsConnection,
  openedWith,
  toConfigureArgs,
  withChannelState,
} from './update'
import { DomChannelBody } from './view'

/** A four-column grid, read as a ladder. */
export const DOM_ICON_PATH =
  'M9 4.5v15m6-15v15M4.5 4.5h15a1.5 1.5 0 0 1 1.5 1.5v12a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18V6a1.5 1.5 0 0 1 1.5-1.5Z'

export const DOM_LABEL = 'DOM'

/**
 * One DOM channel's card: the price-level ladder of one symbol, and the form that asks the
 * server for a configuration. Its live side runs while the card is open and the channel is
 * opening or opened.
 */
export const DomChannelNoDeps = Html.component({
  name: 'DomChannel',
  props: ChannelProps,
  model: DomChannelModel,
  message: DomChannelMessage,
}).make({
  init: ($) => initDomChannel($.props),
  update: {
    SucceededOpenDomChannel: ($, succeeded) => $.evolve({ lifecycle: openedWith(succeeded) }),
    FailedOpenDomChannel: ($, { error }) =>
      $.evolve({ lifecycle: failedToOpen, errorLog: logError(error) }),
    ReceivedSnapshot: ($, { snapshot }) =>
      $.evolve({
        lifecycle: modifyOpened((opened) =>
          UiStruct.evolve(opened, { maybeSnapshot: Option.some(snapshot) })
        ),
      }),
    ChangedChannelState: ($, { channelState }) =>
      $.evolve({ lifecycle: withChannelState(channelState) }),
    ChangedAppliedConfig: ($, { applied }) =>
      $.evolve({ lifecycle: modifyOpened((opened) => UiStruct.evolve(opened, { applied })) }),
    ReportedChannelError: ($, { error }) => $.evolve({ errorLog: logError(error) }),
    FailedConnector: ($, { error }) =>
      $.evolve({
        card: closeChannelCard,
        lifecycle: closeLifecycle,
        errorLog: logError(error),
      }),
    ToggledConfiguration: ($, { open }) =>
      $.evolve({
        lifecycle: modifyOpened((opened) => UiStruct.evolve(opened, { isConfigurationOpen: open })),
      }),
    UpdatedAcceptAggregationPeriod: ($, { value }) =>
      $.evolve({
        lifecycle: modifyAcceptForm((form) => UiStruct.evolve(form, { aggregationPeriod: value })),
      }),
    UpdatedAcceptDepthLimit: ($, { value }) =>
      $.evolve({
        lifecycle: modifyAcceptForm((form) => UiStruct.evolve(form, { depthLimit: value })),
      }),
    UpdatedAcceptOrderFields: ($, { value }) =>
      $.evolve({
        lifecycle: modifyAcceptForm((form) => UiStruct.evolve(form, { orderFields: value })),
      }),
    ClickedApplyConfiguration: ($) =>
      $.model.lifecycle._tag === 'Opened'
        ? $.run(ConfigureDomChannel.make(toConfigureArgs($.model.lifecycle.acceptForm)))
        : $.model,
    SucceededConfigureDomChannel: ($) => $.model,
    FailedConfigureDomChannel: ($, { error }) => $.evolve({ errorLog: logError(error) }),
    ClickedToggleCard: ($) => $.evolve({ card: toggleChannelCard }),
    ClickedCloseCard: ($) => $.evolve({ card: closeChannelCard, lifecycle: closeLifecycle }),
    ClickedClearCardErrors: ($) =>
      $.evolve({ card: withChannelErrorList(false), errorLog: clearErrors }),
    RequestedOpenCardErrors: ($) => $.evolve({ card: withChannelErrorList(true) }),
    RequestedCloseCardErrors: ($) => $.evolve({ card: withChannelErrorList(false) }),
  },
  subscriptions: ({ model, props }) => [
    isChannelCardOpen(model.card) &&
      needsConnection(model.lifecycle) &&
      channelLive({
        channelId: props.channelId,
        channel: { maybeConfig: model.maybeConfig },
        connect,
        onDefect: (error) => DomChannelMessage.FailedConnector({ error }),
      }),
  ],
  view: (h, model) =>
    Kit.ChannelCard(h, {
      channelId: h.props.channelId,
      label: DOM_LABEL,
      iconPath: DOM_ICON_PATH,
      card: model.card,
      summary: summarize(model),
      onToggle: DomChannelMessage.ClickedToggleCard(),
      onClose: DomChannelMessage.ClickedCloseCard(),
      onClearErrors: DomChannelMessage.ClickedClearCardErrors(),
      onRequestedOpenErrors: DomChannelMessage.RequestedOpenCardErrors(),
      onRequestedCloseErrors: DomChannelMessage.RequestedCloseCardErrors(),
      // NOTE: a closed card keeps its body as a record: its lifecycle is `Closed`, which the
      // body draws as the last book received, with no configuration form.
      children: [DomChannelBody(h, model)],
    }),
})

/**
 * The DOM channel as the console renders it: it brings its Command and its live handle, built
 * once per card, so the Command acts on the channel of the card that issued it.
 */
export const DomChannel = DomChannelNoDeps.pipe(
  Component.provide(ConfigureDomChannel.layer.pipe(Layer.provideMerge(DomHandle.layer)), {
    local: true,
  })
)
