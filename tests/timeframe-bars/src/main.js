/* eslint-env browser */

import { CandlestickSeries, ColorType, CrosshairMode, LineSeries, createChart } from 'lightweight-charts';
import tickCsvUrl from './6E_tick.csv?url';

const UNITS_PER_SECOND = 27;
const EMA_PERIOD = 20;
const MIN_BODY_CSS_PX = 5;

// Each length is an integer number of 1/27-second units, and each is three
// times the previous one, so a 405-minute boundary closes every series.
const TIMEFRAMES = [
	{ id: 's100/27', units: 100, width: 1, color: '#42a5f5' },
	{ id: 's100/9', units: 300, width: 3, color: '#26c6da' },
	{ id: 's100/3', units: 900, width: 9, color: '#9ccc65' },
	{ id: 's100', units: 2700, width: 27, color: '#ffd54f' },
	{ id: '5m', units: 8100, width: 81, color: '#ff8a65' },
	{ id: '15m', units: 24300, width: 243, color: '#ba68c8' },
	{ id: '45m', units: 72900, width: 729, color: '#f06292' },
	{ id: '135m', units: 218700, width: 2187, color: '#4fc3f7' },
	{ id: '405m', units: 656100, width: 6561, color: '#ffab91' },
];

const parseTicks = csv => {
	const lines = csv.split('\n');
	const ticks = [];
	for (let i = 1; i < lines.length; i += 1) {
		const line = lines[i].trim();
		if (line.length === 0) {
			continue;
		}
		const fields = line.split(',');
		const seconds = Number(fields[0]);
		ticks.push({
			units: seconds * UNITS_PER_SECOND,
			price: Number(fields[4]),
		});
	}
	return ticks;
};

const aggregateTicks = (ticks, barUnits, originUnits) => {
	const bars = [];
	let bucketUnits = -1;
	let open = 0;
	let high = 0;
	let low = 0;
	let close = 0;
	const pushBar = () => {
		bars.push({
			time: bucketUnits / UNITS_PER_SECOND,
			open,
			high,
			low,
			close,
		});
	};
	for (const tick of ticks) {
		const nextBucket = (Math.floor((tick.units - originUnits) / barUnits) * barUnits) + originUnits;
		if (nextBucket !== bucketUnits) {
			if (bucketUnits !== -1) {
				pushBar();
			}
			bucketUnits = nextBucket;
			open = tick.price;
			high = tick.price;
			low = tick.price;
			close = tick.price;
		} else {
			high = Math.max(high, tick.price);
			low = Math.min(low, tick.price);
			close = tick.price;
		}
	}
	if (bucketUnits !== -1) {
		pushBar();
	}
	return bars;
};

// Small slots exist only inside a highest-timeframe bar that has ticks.
// Each such bar keeps its whole window, so candles stay one bar apart and
// the unfinished last bar still reaches its close. Empty stretches between
// those bars, such as a weekend, are left out.
const fillInsideHighestBars = (bars, barUnits, highestBars, highestUnits) => {
	const byUnits = new Map(bars.map(bar => [Math.round(bar.time * UNITS_PER_SECOND), bar]));
	const filled = [];
	for (const highestBar of highestBars) {
		const openUnits = Math.round(highestBar.time * UNITS_PER_SECOND);
		const endUnits = openUnits + highestUnits;
		for (let units = openUnits; units < endUnits; units += barUnits) {
			const bar = byUnits.get(units);
			filled.push(bar !== undefined ? bar : { time: units / UNITS_PER_SECOND });
		}
	}
	return filled;
};

const gridHasUnit = (gridUnits, units) => {
	let low = 0;
	let high = gridUnits.length - 1;
	while (low <= high) {
		const mid = Math.floor((low + high) / 2);
		const value = gridUnits[mid];
		if (value === units) {
			return true;
		}
		if (value < units) {
			low = mid + 1;
		} else {
			high = mid - 1;
		}
	}
	return false;
};

const firstGridUnitAfter = (gridUnits, units) => {
	let low = 0;
	let high = gridUnits.length;
	while (low < high) {
		const mid = Math.floor((low + high) / 2);
		if (gridUnits[mid] <= units) {
			low = mid + 1;
		} else {
			high = mid;
		}
	}
	return low < gridUnits.length ? gridUnits[low] : null;
};

const exponentialMovingAverage = (bars, period) => {
	if (bars.length < period) {
		return [];
	}
	const multiplier = 2 / (period + 1);
	let sum = 0;
	for (let i = 0; i < period; i += 1) {
		sum += bars[i].close;
	}
	let ema = sum / period;
	const values = [{ time: bars[period - 1].time, value: ema }];
	for (let i = period; i < bars.length; i += 1) {
		ema = ((bars[i].close - ema) * multiplier) + ema;
		values.push({ time: bars[i].time, value: ema });
	}
	return values;
};

const shiftToClose = (points, barUnits) => points.map(point => ({
	...point,
	time: (Math.round(point.time * UNITS_PER_SECOND) + barUnits) / UNITS_PER_SECOND,
}));

const seriesWithGaps = (bars, values, barUnits, gridUnits) => {
	if (values.length === 0) {
		return values;
	}
	const barUnitsByTime = new Map(bars.map(bar => [bar.time, Math.round(bar.time * UNITS_PER_SECOND)]));
	const points = [values[0]];
	for (let i = 1; i < values.length; i += 1) {
		const previousUnits = barUnitsByTime.get(values[i - 1].time);
		const nextUnits = barUnitsByTime.get(values[i].time);
		if (nextUnits - previousUnits > barUnits) {
			let breakUnits = previousUnits + barUnits;
			if (!gridHasUnit(gridUnits, breakUnits) || breakUnits >= nextUnits) {
				breakUnits = firstGridUnitAfter(gridUnits, previousUnits);
			}
			if (breakUnits !== null && breakUnits < nextUnits) {
				points.push({ time: breakUnits / UNITS_PER_SECOND });
			}
		}
		points.push(values[i]);
	}
	return points;
};

// Same body width as PaneRendererCandlesticks, in device pixels.
const optimalCandlestickWidth = (barSpacing, pixelRatio) => {
	const barSpacingSpecialCaseFrom = 2.5;
	const barSpacingSpecialCaseTo = 4;
	const barSpacingSpecialCaseCoeff = 3;
	if (barSpacing >= barSpacingSpecialCaseFrom && barSpacing <= barSpacingSpecialCaseTo) {
		return Math.floor(barSpacingSpecialCaseCoeff * pixelRatio);
	}
	const barSpacingReducingCoeff = 0.2;
	const coeff = 1 - ((barSpacingReducingCoeff * Math.atan(Math.max(barSpacingSpecialCaseTo, barSpacing) - barSpacingSpecialCaseTo)) / (Math.PI * 0.5));
	const res = Math.floor(barSpacing * coeff * pixelRatio);
	const scaledBarSpacing = Math.floor(barSpacing * pixelRatio);
	const optimal = Math.min(res, scaledBarSpacing);
	return Math.max(Math.floor(pixelRatio), optimal);
};

const renderedBodyCssWidth = (barSpacing, slotCount, pixelRatio) => {
	let barWidth = optimalCandlestickWidth(barSpacing * slotCount, pixelRatio);
	if (barWidth >= 2) {
		const wickWidth = Math.floor(pixelRatio);
		if ((wickWidth % 2) !== (barWidth % 2)) {
			barWidth -= 1;
		}
	}
	return barWidth / pixelRatio;
};

const requireElement = id => {
	const element = document.getElementById(id);
	if (element === null) {
		throw new Error(`Missing #${id}`);
	}
	return element;
};

const loadChart = async () => {
	const tickResponse = await fetch(tickCsvUrl);
	if (!tickResponse.ok) {
		throw new Error(`Failed to load tick data (${tickResponse.status})`);
	}
	const tickCsv = await tickResponse.text();

	const originUnits = 0;
	const ticks = parseTicks(tickCsv);
	const barsByTimeframe = new Map(TIMEFRAMES.map(timeframe => [
		timeframe.id,
		aggregateTicks(ticks, timeframe.units, originUnits),
	]));
	const smallest = TIMEFRAMES[0];
	const highest = TIMEFRAMES[TIMEFRAMES.length - 1];
	const plotBarsByTimeframe = new Map(TIMEFRAMES.map(timeframe => [
		timeframe.id,
		timeframe.id === smallest.id
			? fillInsideHighestBars(
				barsByTimeframe.get(timeframe.id),
				timeframe.units,
				barsByTimeframe.get(highest.id),
				highest.units
			)
			: barsByTimeframe.get(timeframe.id),
	]));
	const gridUnits = plotBarsByTimeframe.get(smallest.id).map(point => Math.round(point.time * UNITS_PER_SECOND));

	const chartElement = requireElement('chart');
	const chart = createChart(chartElement, {
		autoSize: true,
		layout: {
			background: { type: ColorType.Solid, color: '#131722' },
			textColor: '#d1d4dc',
		},
		grid: {
			vertLines: { color: '#2a2e39' },
			horzLines: { color: '#2a2e39' },
		},
		timeScale: {
			timeVisible: true,
			secondsVisible: true,
			barSpacing: 6 / 81,
			minBarSpacing: 0.001,
			enableConflation: true,
		},
		crosshair: {
			mode: CrosshairMode.Normal,
			doNotSnapToHiddenSeriesIndices: true,
		},
	});

	let crosshairVisible = true;
	chartElement.classList.add('crosshair-on');

	const setCrosshairVisible = visible => {
		crosshairVisible = visible;
		chart.applyOptions({
			crosshair: {
				mode: visible ? CrosshairMode.Normal : CrosshairMode.Hidden,
			},
		});
		chartElement.classList.toggle('crosshair-on', visible);
	};

	// Mouse button 3 is the middle button. It toggles the crosshair.
	chartElement.addEventListener('mousedown', event => {
		if (event.button !== 1) {
			return;
		}
		event.preventDefault();
		setCrosshairVisible(!crosshairVisible);
	});

	const priceFormat = {
		type: 'price',
		precision: 2,
		minMove: 0.01,
	};

	const candleOptions = {
		upColor: '#26a69a',
		downColor: '#ef5350',
		borderVisible: false,
		wickUpColor: '#26a69a',
		wickDownColor: '#ef5350',
		priceFormat,
	};

	const seriesByTimeframe = new Map(TIMEFRAMES.map(timeframe => {
		const series = chart.addSeries(CandlestickSeries, {
			...candleOptions,
			width: timeframe.width,
			visible: false,
		});
		series.setData(plotBarsByTimeframe.get(timeframe.id));
		return [timeframe.id, series];
	}));

	const emaByTimeframe = new Map();
	const emaPointsByTimeframe = new Map();
	for (const timeframe of TIMEFRAMES) {
		const ema = chart.addSeries(LineSeries, {
			color: timeframe.color,
			lineWidth: 2,
			pointMarkersVisible: true,
			pointMarkersRadius: 3,
			priceLineVisible: false,
			lastValueVisible: true,
			crosshairMarkerVisible: false,
			visible: false,
			priceFormat,
		});
		const bars = barsByTimeframe.get(timeframe.id);
		const points = seriesWithGaps(bars, exponentialMovingAverage(bars, EMA_PERIOD), timeframe.units, gridUnits);
		emaPointsByTimeframe.set(timeframe.id, points);
		ema.setData(points);
		emaByTimeframe.set(timeframe.id, ema);
	}

	const closeTimeButton = requireElement('close-time');
	let closeTimes = true;
	const futureCloseUnits = () => {
		const lastTickUnits = ticks[ticks.length - 1].units;
		let latest = 0;
		for (const timeframe of TIMEFRAMES) {
			const openUnits = Math.floor(lastTickUnits / timeframe.units) * timeframe.units;
			latest = Math.max(latest, openUnits + timeframe.units);
		}
		return latest;
	};

	// The in-progress bar closes after the last tick. Keep a slot there so that
	// candle lands on its close instead of the previous bar's index.
	const projectToClose = (points, timeframe) => {
		const shifted = shiftToClose(points, timeframe.units);
		if (timeframe.id !== smallest.id || shifted.length === 0) {
			return shifted;
		}
		const projected = shifted.slice();
		let units = Math.round(projected[projected.length - 1].time * UNITS_PER_SECOND);
		const latest = futureCloseUnits();
		while (units + smallest.units <= latest) {
			units += smallest.units;
			projected.push({ time: units / UNITS_PER_SECOND });
		}
		return projected;
	};

	const applyTimeMode = preserveRange => {
		const range = preserveRange ? chart.timeScale().getVisibleLogicalRange() : null;
		for (const timeframe of TIMEFRAMES) {
			const plotBars = plotBarsByTimeframe.get(timeframe.id);
			const emaPoints = emaPointsByTimeframe.get(timeframe.id);
			seriesByTimeframe.get(timeframe.id).setData(
				closeTimes ? projectToClose(plotBars, timeframe) : plotBars
			);
			emaByTimeframe.get(timeframe.id).setData(
				closeTimes ? shiftToClose(emaPoints, timeframe.units) : emaPoints
			);
		}
		const openPoints = plotBarsByTimeframe.get(smallest.id);
		const projectedPoints = closeTimes ? projectToClose(openPoints, smallest) : openPoints;
		fullSpan = projectedPoints.length - 1;
		if (range !== null) {
			// Every slot moves by one smallest bar, so slide the view with it and keep the zoom.
			const indexShift = closeTimes ? -1 : 1;
			chart.timeScale().setVisibleLogicalRange({
				from: range.from + indexShift,
				to: range.to + indexShift,
			});
		}
	};

	closeTimeButton.addEventListener('click', () => {
		closeTimes = !closeTimes;
		closeTimeButton.setAttribute('aria-pressed', closeTimes ? 'true' : 'false');
		applyTimeMode(true);
	});

	const toggleEma = event => {
		const button = event.currentTarget;
		const visible = button.getAttribute('aria-pressed') !== 'true';
		button.setAttribute('aria-pressed', visible ? 'true' : 'false');
		emaByTimeframe.get(button.dataset.ema).applyOptions({ visible });
	};

	const legend = document.createElement('div');
	legend.className = 'legend';
	for (const timeframe of TIMEFRAMES) {
		const item = document.createElement('button');
		item.type = 'button';
		item.dataset.ema = timeframe.id;
		item.setAttribute('aria-pressed', 'false');
		const swatch = document.createElement('i');
		swatch.style.background = timeframe.color;
		item.append(swatch, document.createTextNode(`${timeframe.id} EMA`));
		item.addEventListener('click', toggleEma);
		legend.append(item);
	}
	requireElement('zoom').before(legend);

	const buttons = [...document.querySelectorAll('.toolbar > button[data-timeframe]')];
	const automaticButton = requireElement('automatic');
	let automatic = automaticButton.getAttribute('aria-pressed') === 'true';
	let shownTimeframe = null;

	const plotPixelRatio = () => {
		const canvases = [...requireElement('chart').querySelectorAll('canvas')];
		if (canvases.length === 0) {
			return window.devicePixelRatio || 1;
		}
		const plot = canvases.reduce((widest, canvas) => (
			canvas.clientWidth > widest.clientWidth ? canvas : widest
		));
		const ratio = plot.clientWidth > 0 ? plot.width / plot.clientWidth : window.devicePixelRatio || 1;
		return ratio > 0 ? ratio : 1;
	};

	const finestTimeframe = () => {
		const barSpacing = chart.timeScale().options().barSpacing;
		const pixelRatio = plotPixelRatio();
		for (const timeframe of TIMEFRAMES) {
			if (renderedBodyCssWidth(barSpacing, timeframe.width, pixelRatio) >= MIN_BODY_CSS_PX) {
				return timeframe.id;
			}
		}
		return TIMEFRAMES[TIMEFRAMES.length - 1].id;
	};

	const showTimeframe = timeframeId => {
		if (shownTimeframe === timeframeId) {
			return;
		}
		shownTimeframe = timeframeId;
		for (const [id, series] of seriesByTimeframe) {
			series.applyOptions({ visible: id === timeframeId });
		}
		for (const button of buttons) {
			button.setAttribute('aria-pressed', button.dataset.timeframe === timeframeId ? 'true' : 'false');
		}
	};

	const applyAutomatic = () => {
		if (automatic) {
			showTimeframe(finestTimeframe());
		}
	};

	const selectTimeframe = event => {
		automatic = false;
		automaticButton.setAttribute('aria-pressed', 'false');
		showTimeframe(event.currentTarget.dataset.timeframe);
	};

	for (const button of buttons) {
		button.addEventListener('click', selectTimeframe);
	}

	automaticButton.addEventListener('click', () => {
		automatic = !automatic;
		automaticButton.setAttribute('aria-pressed', automatic ? 'true' : 'false');
		applyAutomatic();
	});

	let fullSpan = plotBarsByTimeframe.get(smallest.id).length - 1;
	const scrollback = requireElement('scrollback');
	const thumb = requireElement('scrollback-thumb');
	let dragging = false;

	const alignScrollback = () => {
		const scaleWidth = chart.timeScale().width();
		const canvas = [...chartElement.querySelectorAll('canvas')]
			.find(item => Math.abs(item.clientWidth - scaleWidth) < 1);
		if (canvas === undefined || scaleWidth <= 0) {
			return;
		}
		const host = scrollback.parentElement;
		if (host === null) {
			return;
		}
		const hostRect = host.getBoundingClientRect();
		const canvasRect = canvas.getBoundingClientRect();
		scrollback.style.marginLeft = `${canvasRect.left - hostRect.left}px`;
		scrollback.style.width = `${canvasRect.width}px`;
	};

	const paintThumb = range => {
		const trackWidth = scrollback.clientWidth;
		if (range === null || fullSpan <= 0 || trackWidth <= 0) {
			return;
		}
		let start = range.from / fullSpan;
		let fraction = (range.to - range.from) / fullSpan;
		if (start < 0) {
			fraction += start;
			start = 0;
		}
		if (start + fraction > 1) {
			fraction = 1 - start;
		}
		fraction = Math.max(0, fraction);
		const minPx = Math.min(14, trackWidth);
		const widthPx = Math.min(trackWidth, Math.max(fraction * trackWidth, minPx));
		const leftPx = Math.max(0, Math.min(trackWidth - widthPx, start * trackWidth));
		thumb.style.left = `${leftPx}px`;
		thumb.style.width = `${widthPx}px`;
		scrollback.setAttribute('aria-valuenow', String(Math.round(start * 100)));
	};

	// Same edges as the chart: two bars stay visible, and the window may sit
	// before the first bar or past the last one. rightOffset 0 keeps the last
	// bar on the right edge, so from = rightOffset + fullSpan - span.
	const scrollBounds = span => {
		const scale = chart.timeScale();
		const options = scale.options();
		const visibleBars = options.barSpacing > 0 ? scale.width() / options.barSpacing : span + 1;
		const edgeBars = Math.min(2, fullSpan + 1, visibleBars);
		const minRightOffset = options.fixLeftEdge
			? visibleBars - fullSpan - 1
			: edgeBars - fullSpan - 1;
		const maxRightOffset = options.fixRightEdge ? 0 : visibleBars - edgeBars;
		return {
			minFrom: minRightOffset + fullSpan - span,
			maxFrom: maxRightOffset + fullSpan - span,
		};
	};

	const moveTo = (from, span, holdFrom) => {
		if (!(span > 0)) {
			return from;
		}
		const bounds = scrollBounds(span);
		const minFrom = holdFrom === undefined ? bounds.minFrom : Math.min(bounds.minFrom, holdFrom);
		const maxFrom = holdFrom === undefined ? bounds.maxFrom : Math.max(bounds.maxFrom, holdFrom);
		const next = Math.max(minFrom, Math.min(maxFrom, from));
		chart.timeScale().scrollToPosition(next + span - fullSpan, false);
		if (dragging) {
			paintThumb({ from: next, to: next + span });
		}
		return next;
	};

	const zoomInput = requireElement('zoom');
	const paintZoom = () => {
		if (document.activeElement === zoomInput) {
			return;
		}
		zoomInput.value = chart.timeScale().options().barSpacing.toString();
	};

	const submitZoom = () => {
		const spacing = Number(zoomInput.value);
		if (!Number.isFinite(spacing) || spacing <= 0) {
			zoomInput.value = chart.timeScale().options().barSpacing.toString();
			return;
		}
		chart.timeScale().applyOptions({ barSpacing: spacing });
		zoomInput.blur();
	};

	zoomInput.addEventListener('change', submitZoom);
	zoomInput.addEventListener('keydown', event => {
		if (event.key === 'Enter') {
			event.preventDefault();
			submitZoom();
		}
	});

	let keyFrom = null;

	const onVisibleLogicalRangeChange = range => {
		keyFrom = null;
		applyAutomatic();
		paintZoom();
		if (!dragging) {
			paintThumb(range);
		}
	};

	const onThumbPointerDown = event => {
		if (event.button !== 0) {
			return;
		}
		const range = chart.timeScale().getVisibleLogicalRange();
		if (range === null) {
			return;
		}
		dragging = true;
		scrollback.focus({ preventScroll: true });
		const originX = event.clientX;
		const originFrom = range.from;
		const span = range.to - range.from;
		const onMove = moveEvent => {
			const trackWidth = scrollback.clientWidth;
			if (trackWidth <= 0) {
				return;
			}
			const delta = (moveEvent.clientX - originX) / trackWidth * fullSpan;
			moveTo(originFrom + delta, span, originFrom);
		};
		const onUp = () => {
			dragging = false;
			thumb.removeEventListener('pointermove', onMove);
			thumb.removeEventListener('pointerup', onUp);
			thumb.removeEventListener('pointercancel', onUp);
			paintThumb(chart.timeScale().getVisibleLogicalRange());
		};
		thumb.setPointerCapture(event.pointerId);
		thumb.addEventListener('pointermove', onMove);
		thumb.addEventListener('pointerup', onUp);
		thumb.addEventListener('pointercancel', onUp);
		event.stopPropagation();
		event.preventDefault();
	};

	const onTrackPointerDown = event => {
		if (event.button !== 0 || event.target === thumb) {
			return;
		}
		const range = chart.timeScale().getVisibleLogicalRange();
		const trackWidth = scrollback.clientWidth;
		if (range === null || trackWidth <= 0) {
			return;
		}
		const span = range.to - range.from;
		const fraction = (event.clientX - scrollback.getBoundingClientRect().left) / trackWidth;
		scrollback.focus({ preventScroll: true });
		moveTo(fraction * fullSpan - span / 2, span);
	};

	const onScrollbackKeyDown = event => {
		const range = chart.timeScale().getVisibleLogicalRange();
		if (range === null) {
			return;
		}
		const span = range.to - range.from;
		if (event.key === 'Home') {
			moveTo(0, span);
		} else if (event.key === 'End') {
			moveTo(fullSpan - span, span);
		} else {
			return;
		}
		event.preventDefault();
	};

	const isTypingTarget = target => target instanceof HTMLInputElement
		|| target instanceof HTMLTextAreaElement
		|| (target instanceof HTMLElement && target.isContentEditable);

	const onBarScrollKey = event => {
		if (event.altKey || event.ctrlKey || event.metaKey || isTypingTarget(event.target)) {
			return;
		}
		if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') {
			return;
		}
		const range = chart.timeScale().getVisibleLogicalRange();
		const timeframe = TIMEFRAMES.find(item => item.id === shownTimeframe);
		if (range === null || timeframe === undefined) {
			return;
		}
		const direction = event.key === 'ArrowRight' ? 1 : -1;
		const origin = keyFrom === null ? range.from : keyFrom;
		keyFrom = moveTo(origin + (direction * timeframe.width), range.to - range.from);
		event.preventDefault();
	};

	thumb.addEventListener('pointerdown', onThumbPointerDown);
	scrollback.addEventListener('pointerdown', onTrackPointerDown);
	scrollback.addEventListener('keydown', onScrollbackKeyDown);
	document.addEventListener('keydown', onBarScrollKey);
	chart.timeScale().subscribeVisibleLogicalRangeChange(onVisibleLogicalRangeChange);
	chart.timeScale().subscribeSizeChange(() => {
		alignScrollback();
		paintThumb(chart.timeScale().getVisibleLogicalRange());
	});
	applyTimeMode(false);
	applyAutomatic();
	paintZoom();
	alignScrollback();
	paintThumb(chart.timeScale().getVisibleLogicalRange());
};

void loadChart();
