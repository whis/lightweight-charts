# Timeframe bars

One chart is built from the 6E tick prints in `src/6E_tick.csv`. That file stays on disk and is not committed, because it is over GitHub's file size limit. Each row is one print: unix time in seconds and a price. Times are counted in 1/27-second units so every bar length below is an integer count, and each length is three times the one before it:

| Series | Length | Smallest bars |
| --- | --- | --- |
| s100/27 | 100/27 s | 1 |
| s100/9 | 100/9 s | 3 |
| s100/3 | 100/3 s | 9 |
| s100 | 100 s | 27 |
| 5m | 300 s | 81 |
| 15m | 900 s | 243 |
| 45m | 2700 s | 729 |
| 135m | 8100 s | 2187 |
| 405m | 24300 s | 6561 |

Buckets are aligned to the Unix epoch. A 405-minute boundary is therefore a boundary for every smaller series. Prints that fall in a bucket form that bar. Every s100/27 bucket from the first print to the last is kept, and an empty bucket is a gap on the scale. Each candle series sets `width` to the number of those slots it spans. The buttons show one candle series. The others stay attached with `visible: false`.

Each series has a 20-period EMA, seeded with the average of its first 20 closes. Those lines stay visible whichever candles are shown. Click a legend item to hide or show that EMA.

Automatic is on by default. While it is on, zooming selects the finest series whose rendered candle body is at least 5px. Choosing a timeframe button turns Automatic off.

Build the library from the repository root first (`pnpm build:prod`), then from this directory:

```bash
npm install
npm run dev
```

Open the URL Vite prints.
