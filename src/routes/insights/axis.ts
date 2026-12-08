/**
 * The top of a chart's scale: a round number (1, 2, 2.5 or 5 times a power of ten) above
 * the values. One value far above the rest (a home purchase) would flatten every other bar,
 * so then the scale fits the others and that bar is drawn cut off, with its amount.
 */
export function niceTop(v: number): number {
	const p = 10 ** Math.floor(Math.log10(Math.max(1, v)));
	return [1, 2, 2.5, 5, 10].map((m) => m * p).find((x) => x >= v) ?? 10 * p;
}

export function scaleTop(values: number[]): { top: number; cut: boolean } {
	const sorted = values.filter((v) => v > 0).sort((a, b) => a - b);
	if (sorted.length < 3) return { top: niceTop(sorted.at(-1) ?? 1), cut: false };
	// Far above a typical value (over 4 times the median): drawn cut off.
	const typical = sorted[Math.floor(sorted.length / 2)];
	const usual = sorted.filter((v) => v <= typical * 4);
	const highest = sorted.at(-1)!;
	const fits = usual.at(-1)!;
	if (highest > fits * 1.5) return { top: niceTop(fits * 1.15), cut: true };
	return { top: niceTop(highest), cut: false };
}
