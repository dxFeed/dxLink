import type { Html } from '@effect/ui/html'
import { Option } from 'effect'

import { Kit } from '@dxfeed/dxlink-console-foldkit-core'

import { CANDLE_SYMBOLS_DOC_URL, EPOCH_MILLIS_DOC_URL } from '../../../lib/orderSources'
import { DocLink, ICON_CANDLES, ICON_PLAY, WithHelp } from '../../viewKit'
import { FeedChannelMessage } from '../message'
import type { ActiveCandleSubscription, ChartState } from '../model'
import { CandleChart } from './candleChart'

const EMPTY_CANDLES: ActiveCandleSubscription['candles'] = []

/** Candle subscription form over a chart that draws whatever the subscription delivers. */
export const ChartView = (h: Html.H<FeedChannelMessage>, state: ChartState) => {
  const series = Option.getOrElse(state.maybeActive, () => ({
    generation: state.lastGeneration,
    candles: EMPTY_CANDLES,
  }))
  const candleCount = series.candles.length

  return h.div.class('flex flex-col gap-4').children(
    h.div.class('flex flex-col gap-3').children(
      h.h4.class('text-sm font-semibold').children('Candle subscription'),
      h.form
        .on('submit', FeedChannelMessage.SubmittedCandleSubscription())
        .class('grid grid-cols-1 items-start gap-3 md:grid-cols-[repeat(2,1fr)_auto]')
        .children(
          WithHelp(
            h,
            [
              Kit.TextField(h, {
                id: h.id('candle-symbol'),
                label: 'Candle symbol',
                value: state.symbol,
                onInput: (value) => FeedChannelMessage.UpdatedCandleSymbol({ value }),
              }),
            ],
            [DocLink(h, CANDLE_SYMBOLS_DOC_URL, 'Candle symbol'), ', e.g. AAPL{=d}']
          ),
          WithHelp(
            h,
            [
              Kit.TextField(h, {
                id: h.id('candle-from-time'),
                label: 'From time',
                value: state.fromTime,
                onInput: (value) => FeedChannelMessage.UpdatedCandleFromTime({ value }),
              }),
            ],
            [DocLink(h, EPOCH_MILLIS_DOC_URL, 'Unix ms'), ', or 0 for full history']
          ),
          h.div.class('md:pt-5').children(
            Kit.Button(h, {
              label: 'Subscribe',
              type: 'submit',
              iconPath: ICON_PLAY,
              variant: 'Primary',
              disabled: state.symbol.trim() === '',
            })
          )
        )
    ),
    Option.match(state.maybeChartError, {
      onNone: () => null,
      onSome: (reason) => Kit.Notice(h, reason, 'Danger'),
    }),
    h.div.class('flex flex-col gap-2').children(
      h.p.class(`text-xs ${Kit.MUTED_TEXT_CLASS}`).children(
        Option.match(state.maybeActive, {
          onNone: () => 'Set a subscription to load candles.',
          onSome: ({ subscription }) =>
            `${subscription.symbol} · ${candleCount} candle${candleCount === 1 ? '' : 's'}`,
        })
      ),
      h.div.class('relative').children(
        CandleChart(h)
          .class('block h-[360px] w-full')
          .series(series)
          .on('chart-failure', (detail) => FeedChannelMessage.FailedDrawCandles(detail)),
        candleCount === 0
          ? h.div
              .class(
                `absolute inset-0 flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed bg-white dark:bg-zinc-900 ${Kit.DIVIDER_CLASS} ${Kit.MUTED_TEXT_CLASS}`
              )
              .children(
                Kit.Icon(h, ICON_CANDLES, 'size-8'),
                h.p
                  .class('text-sm')
                  .children(
                    Option.isNone(state.maybeActive)
                      ? 'Subscribe to load candles.'
                      : 'Loading candles…'
                  )
              )
          : null
      ),
      h.p.class(`text-xs ${Kit.MUTED_TEXT_CLASS}`).children('Chart powered by DXCharts.')
    )
  )
}
