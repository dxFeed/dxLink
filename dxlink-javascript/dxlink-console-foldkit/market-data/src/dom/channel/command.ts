import { Command } from '@effect/ui'
import { Array, Effect, Option, Schema } from 'effect'

import { errorMessage, reportFailure } from '../failure'
import { DomHandles } from '../service'
import { DomChannelMessage } from './message'

/**
 * Ask the server for a configuration. An absent value means "server default"; the server
 * decides what it honours, and answers through the config listener.
 *
 * Fails when the card has no live channel, or when the client rejects the request.
 */
export class ConfigureDomChannel extends Command.Service<ConfigureDomChannel>()(
  'dom/ConfigureDomChannel',
  {
    args: {
      channelId: Schema.String,
      maybeAggregationPeriod: Schema.Option(Schema.Finite),
      maybeDepthLimit: Schema.Option(Schema.Finite),
      maybeOrderFields: Schema.Option(Schema.Array(Schema.String)),
    },
    success: DomChannelMessage,
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const handles = yield* DomHandles

      return ({ channelId, maybeAggregationPeriod, maybeDepthLimit, maybeOrderFields }) =>
        handles.get(channelId).pipe(
          Effect.flatMap(
            Option.match({
              onNone: () => Effect.fail('DOM channel is not open, so it cannot be configured'),
              onSome: ({ dom }) =>
                Effect.try({
                  try: () => {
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
                  },
                  catch: errorMessage,
                }),
            })
          ),
          Effect.as(DomChannelMessage.SucceededConfigureDomChannel()),
          Effect.catch((message) =>
            Effect.map(reportFailure(message), (error) =>
              DomChannelMessage.FailedConfigureDomChannel({ error })
            )
          )
        )
    })
  )
}
