export const candleSeries = (count: number) =>
  Array.from({ length: count }, (_, index) => ({
    index,
    time: index,
    open: 1,
    high: 3,
    low: 1,
    close: 2,
    volume: 5,
  }))
