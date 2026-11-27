import { UiSchema } from '@effect/ui'
import { Html } from '@effect/ui/html'
import { Option, Schema } from 'effect'

import { ChannelRequestEvents, Kit } from '@dxfeed/dxlink-console-foldkit-core'

import { ORDER_SOURCES_DOC_URL } from '../../lib/orderSources'
import { DomConfigCodec } from '../codec'
import type { Config } from '../domain'

/**
 * The values entered in the DOM request form, and which of its sections are disclosed. The
 * console keeps the form between dialog opens, so several channels of the same kind are quick
 * to open.
 */
export const DomRequestModel = Schema.Struct({
  symbol: Schema.String,
  source: Schema.String,
  feed: Schema.String,
  space: Schema.String,
  isFeedSectionOpen: Schema.Boolean,
})
export type DomRequestModel = typeof DomRequestModel.Type

export const DomRequestMessage = UiSchema.TaggedEnum({
  UpdatedSymbol: { value: Schema.String },
  UpdatedSource: { value: Schema.String },
  UpdatedFeed: { value: Schema.String },
  UpdatedSpace: { value: Schema.String },
  ToggledFeedSection: { open: Schema.Boolean },
  ClickedOpenChannel: {},
  ClickedCancel: {},
})
export type DomRequestMessage = typeof DomRequestMessage.Type

type H = Html.H<DomRequestMessage>

/** AGGREGATE is the price-level source that works without picking a venue. */
export const initDomRequest = (): DomRequestModel => ({
  symbol: 'AAPL',
  source: 'AGGREGATE',
  feed: '',
  space: '',
  isFeedSectionOpen: false,
})

/** A channel needs a symbol; everything else may be left to the server. */
export const toConfig = (model: DomRequestModel): Option.Option<Config.DomConfig> => {
  const symbol = model.symbol.trim()

  return symbol === ''
    ? Option.none()
    : Option.some({
        symbol,
        source: model.source.trim(),
        feed: model.feed.trim(),
        space: model.space.trim(),
      })
}

const OPTIONAL_HELPER_TEXT = 'Optional — leave empty to omit from the request.'

/**
 * A link to external documentation, for use inside helper text. Inherits the surrounding type
 * scale so it does not enlarge the line it sits in.
 */
const DocLink = (h: H, href: string, label: string) =>
  h.a
    .attrs({ href, target: '_blank', rel: 'noreferrer' })
    .class('text-sky-700 underline-offset-2 hover:underline dark:text-sky-400')
    .children(label)

const FeedFields = (h: H, model: DomRequestModel) =>
  h.div.class('flex flex-col gap-5').children(
    Kit.TextField(h, {
      id: h.id('feed'),
      label: 'Feed qualification',
      value: model.feed,
      onInput: (value) => DomRequestMessage.UpdatedFeed({ value }),
      helperText: OPTIONAL_HELPER_TEXT,
    }),
    Kit.TextField(h, {
      id: h.id('space'),
      label: 'Feed space',
      value: model.space,
      onInput: (value) => DomRequestMessage.UpdatedSpace({ value }),
      helperText: OPTIONAL_HELPER_TEXT,
    })
  )

const Fields = (h: H, model: DomRequestModel) =>
  h.div.class('flex flex-col gap-5 pt-2').children(
    Kit.TextField(h, {
      id: h.id('symbol'),
      label: 'Symbol *',
      value: model.symbol,
      onInput: (value) => DomRequestMessage.UpdatedSymbol({ value }),
      helperText: 'Subscription symbol for Depth of Market.',
    }),
    h.div.class('flex flex-col gap-1').children(
      Kit.TextField(h, {
        id: h.id('sources'),
        label: 'Sources',
        value: model.source,
        onInput: (value) => DomRequestMessage.UpdatedSource({ value }),
      }),
      h.p
        .class(`text-xs ${Kit.MUTED_TEXT_CLASS}`)
        .children(
          'Price level sources, comma/space separated — ',
          h.code.children('AGGREGATE'),
          ', ',
          h.code.children('REGIONAL'),
          ', or a venue in lower case such as ',
          h.code.children('ntv'),
          ' or ',
          h.code.children('glbx'),
          '. Full list on ',
          DocLink(h, ORDER_SOURCES_DOC_URL, 'kb.dxfeed.com'),
          '.'
        )
    ),
    Kit.Accordion(h, {
      id: h.id('feed-section'),
      title: 'Feed',
      open: model.isFeedSectionOpen,
      onToggle: (open) => DomRequestMessage.ToggledFeedSection({ open }),
      children: [FeedFields(h, model)],
    })
  )

/** The DOM request form: a symbol, its price-level sources, and an optional feed. */
export const DomRequest = Html.component({
  name: 'DomRequest',
  model: DomRequestModel,
  message: DomRequestMessage,
  events: ChannelRequestEvents,
}).make({
  init: () => initDomRequest(),
  update: {
    UpdatedSymbol: ($, { value }) => $.evolve({ symbol: value }),
    UpdatedSource: ($, { value }) => $.evolve({ source: value }),
    UpdatedFeed: ($, { value }) => $.evolve({ feed: value }),
    UpdatedSpace: ($, { value }) => $.evolve({ space: value }),
    ToggledFeedSection: ($, { open }) => $.evolve({ isFeedSectionOpen: open }),
    ClickedOpenChannel: ($) =>
      Option.match(toConfig($.model), {
        onNone: () => $.model,
        onSome: (config) =>
          $.emit(ChannelRequestEvents.RequestedOpen({ config: DomConfigCodec.encode(config) })),
      }),
    ClickedCancel: ($) => $.emit(ChannelRequestEvents.RequestedCancel()),
  },
  view: (h, model) =>
    Kit.RequestForm(h, {
      onOpen: Option.as(toConfig(model), DomRequestMessage.ClickedOpenChannel()),
      onCancel: DomRequestMessage.ClickedCancel(),
      children: [Fields(h, model)],
    }),
})
