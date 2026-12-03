import { expect, test, vi } from 'vitest'

import { candleSeries } from '../candles.fixture'
import { CandleChart } from './candleChart'

const { createChart } = vi.hoisted(() => ({
  createChart: vi.fn((_element: Element) => ({ setData: vi.fn(), destroy: vi.fn() })),
}))
vi.mock('@devexperts/dxcharts-lite', () => ({ createChart }))

test('each chart renders its own series after a removal, theme change and remount', async () => {
  const element = document.createElement(CandleChart.tag)
  const sibling = document.createElement(CandleChart.tag)
  const container = document.createElement('div')
  const series = (count: number) => ({ generation: 1, candles: candleSeries(count) })
  const drawn = (...ids: string[]) => ({
    candles: ids.map((id) => expect.objectContaining({ id })),
  })
  Object.assign(element, { series: series(2) })
  Object.assign(sibling, { series: series(3) })
  container.append(element, sibling)
  document.body.append(container)
  try {
    const first = createChart.mock.results[0]?.value
    const second = createChart.mock.results[1]?.value
    expect(first?.setData).toHaveBeenLastCalledWith(drawn('0', '1'))
    Object.assign(element, { series: series(1) })
    expect(first?.setData).toHaveBeenLastCalledWith(drawn('0'))
    expect(second?.setData).toHaveBeenLastCalledWith(drawn('0', '1', '2'))

    container.classList.add('dark')
    await vi.waitFor(() => expect(first?.destroy).toHaveBeenCalledOnce())
    const themed = createChart.mock.results[2]?.value
    expect(themed?.setData).toHaveBeenLastCalledWith(drawn('0'))
    element.remove()
    expect(themed?.destroy).toHaveBeenCalledOnce()
    container.append(element)
    expect(createChart.mock.lastCall?.[0]).toBe(element)
    expect(createChart.mock.results.at(-1)?.value.setData).toHaveBeenLastCalledWith(drawn('0'))
  } finally {
    container.remove()
  }
})
