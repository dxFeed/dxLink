import { Command } from 'effect/ui'
import { Array, Effect, Option, Schema } from 'effect'

import { ChannelFailure, attempt } from '../../lib/failure'
import { reportFailure } from '../failure'
import { DomHandle } from '../service'
import { DomChannelMessage } from './message'

/**
 * Ask the server for a configuration. An absent value means "server default"; the server
 * decides what it honours, and answers through the config listener.
 *
 * Acts on the live channel of the card that issued it, which it finds in the card's
 * {@link DomHandle}. Fails when the card has no live channel, or when the client rejects the
 * request.
 */
export class ConfigureDomChannel extends Command.Service<ConfigureDomChannel>()(
  'dom/ConfigureDomChannel',
  {
    args: {
      maybeAggregationPeriod: Schema.Option(Schema.Finite),
      maybeDepthLimit: Schema.Option(Schema.Finite),
      maybeOrderFields: Schema.Option(Schema.Array(Schema.String)),
    },
    success: DomChannelMessage,
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const slot = yield* DomHandle

      return ({ maybeAggregationPeriod, maybeDepthLimit, maybeOrderFields }) =>
        slot.get.pipe(
          Effect.flatMap(
            Option.match({
              onNone: () =>
                Effect.fail(
                  new ChannelFailure({
                    message: 'DOM channel is not open, so it cannot be configured',
                  })
                ),
              onSome: (dom) =>
                attempt(() => {
                  dom.configure({
                    ...Option.match(maybeAggregationPeriod, {
                      onNone: () => ({}),
                      onSome: (acceptAggregationPeriod) => ({ acceptAggregationPeriod }),
                    }),
                    ...Option.match(maybeDepthLimit, {
                      onNone: () => ({}),
                      onSome: (acceptDepthLimit) => ({ acceptDepthLimit }),
                    }),
                    ...Option.match(maybeOrderFields, {
                      onNone: () => ({}),
                      onSome: (orderFields) => ({
                        acceptOrderFields: Array.fromIterable(orderFields),
                      }),
                    }),
                  })
                }),
            })
          ),
          Effect.as(DomChannelMessage.SucceededConfigureDomChannel()),
          Effect.catchTag('ChannelFailure', (failure) =>
            Effect.map(reportFailure(failure), (error) =>
              DomChannelMessage.FailedConfigureDomChannel({ error })
            )
          )
        )
    })
  )
}
