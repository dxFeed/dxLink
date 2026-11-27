import { type Chart, createChart } from '@devexperts/dxcharts-lite'
import { Html } from '@effect/ui/html'
import { Schema } from 'effect'

import { Candle } from '../../domain/candles'
import { describeCause } from '../../../lib/failure'

const Series = Schema.Struct({ generation: Schema.Finite, candles: Schema.Array(Candle) })
type Series = typeof Series.Type
const ChartFailure = Schema.Struct({ generation: Schema.Finite, reason: Schema.String })

/**
 * The candle chart element: it draws `series` with dxcharts-lite, and reports a series it could
 * not draw as `chart-failure`. Importing this module registers the element.
 */
export const CandleChart = Html.customElement({
  tag: 'dxlink-candle-chart',
  properties: { series: Series },
  events: { 'chart-failure': ChartFailure },
})

type ChartCandle = Readonly<{
  id: string
  timestamp: number
  open: number
  close: number
  hi: number
  lo: number
  volume: number
}>

const toChartCandle = (candle: Candle): ChartCandle => ({
  id: String(candle.index),
  timestamp: candle.time,
  open: Number(candle.open),
  close: Number(candle.close),
  hi: Number(candle.high),
  lo: Number(candle.low),
  volume: Number(candle.volume),
})

type Scheme = 'Light' | 'Dark'

type Palette = Readonly<{
  paper: string
  background: string
  textPrimary: string
  textSecondary: string
  divider: string
  up: string
  down: string
}>

/** Literal colours matching the console's surfaces: a canvas cannot paint with a class. */
const PALETTES: Readonly<Record<Scheme, Palette>> = {
  Light: {
    paper: '#ffffff',
    background: '#fafafa',
    textPrimary: '#18181b',
    textSecondary: '#71717a',
    divider: '#e4e4e7',
    up: '#059669',
    down: '#dc2626',
  },
  Dark: {
    paper: '#18181b',
    background: '#09090b',
    textPrimary: '#f4f4f5',
    textSecondary: '#a1a1aa',
    divider: '#27272a',
    up: '#10b981',
    down: '#f87171',
  },
}

const chartColors = (palette: Palette) => {
  const candleTheme = {
    upColor: palette.up,
    downColor: palette.down,
    noneColor: palette.textSecondary,
    upWickColor: palette.up,
    downWickColor: palette.down,
    noneWickColor: palette.textSecondary,
  }
  const backgroundMode: 'regular' = 'regular'

  return {
    candleTheme,
    activeCandleTheme: candleTheme,
    chartAreaTheme: {
      backgroundMode,
      backgroundColor: palette.paper,
      backgroundGradientTopColor: palette.paper,
      backgroundGradientBottomColor: palette.paper,
      gridColor: palette.divider,
    },
    yAxis: {
      backgroundColor: palette.paper,
      zeroPercentLine: palette.divider,
      labelTextColor: palette.textSecondary,
      labelInvertedTextColor: palette.paper,
      labelBoxColor: palette.textSecondary,
      rectLabelTextColor: palette.textPrimary,
      rectLabelInvertedTextColor: palette.paper,
    },
    xAxis: {
      backgroundColor: palette.paper,
      labelTextColor: palette.textSecondary,
    },
    crossTool: {
      lineColor: palette.textSecondary,
      labelBoxColor: palette.background,
      labelTextColor: palette.textPrimary,
    },
    waterMarkTheme: {
      firstRowColor: 'transparent',
      secondRowColor: 'transparent',
      thirdRowColor: 'transparent',
    },
  }
}

/** The scheme on screen: dark exactly when an ancestor carries the `dark` class. */
const schemeOf = (element: Element): Scheme =>
  element.closest('.dark') === null ? 'Light' : 'Dark'

if (typeof customElements !== 'undefined' && !customElements.get(CandleChart.tag)) {
  customElements.define(
    CandleChart.tag,
    class extends HTMLElement {
      private current: Series = { generation: 0, candles: [] }
      private chart: Chart | undefined
      private scheme?: Scheme
      private observer?: MutationObserver

      set series(series: Series) {
        if (
          series.generation === this.current.generation &&
          series.candles === this.current.candles
        ) {
          return
        }
        this.current = series
        if (this.isConnected) {
          this.draw()
        }
      }

      connectedCallback(): void {
        this.draw()
        this.observer = new MutationObserver(() => {
          if (schemeOf(this) !== this.scheme) {
            this.draw()
          }
        })
        this.observer.observe(this.ownerDocument.documentElement, {
          attributes: true,
          attributeFilter: ['class'],
          subtree: true,
        })
      }

      disconnectedCallback(): void {
        this.observer?.disconnect()
        this.chart?.destroy()
        this.chart = undefined
      }

      private draw(): void {
        const scheme = schemeOf(this)
        try {
          if (!this.chart || scheme !== this.scheme) {
            this.chart?.destroy()
            this.chart = undefined
            this.scheme = scheme
            this.chart = createChart(this, { colors: chartColors(PALETTES[scheme]) })
          }
          this.chart.setData({ candles: this.current.candles.map(toChartCandle) })
        } catch (cause) {
          // NOTE: a draw runs in the element's own callbacks, where no Effect is running, so a
          // dxcharts failure is caught here and becomes the element's `chart-failure` event.
          // The first draw runs as the element connects, which can precede the view
          // listening for that event, so the failure is reported a microtask later.
          const series = this.current
          queueMicrotask(() => {
            if (this.isConnected && this.current === series) {
              this.dispatchEvent(
                new CustomEvent('chart-failure', {
                  detail: { generation: series.generation, reason: describeCause(cause) },
                })
              )
            }
          })
        }
      }
    }
  )
}
