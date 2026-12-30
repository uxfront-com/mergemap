/**
 * Orders two strings by code point, which is the order of their UTF-8 bytes and what Rust gives.
 * JavaScript's own order compares UTF-16 units, and differs past U+FFFF.
 */
export function byCodePoint(left: string, right: string): number {
	let index = 0;
	while (index < left.length && index < right.length) {
		const a = left.codePointAt(index) ?? 0;
		const b = right.codePointAt(index) ?? 0;
		if (a !== b) {
			return a - b;
		}
		index += a > 0xff_ff ? 2 : 1;
	}
	return left.length - right.length;
}
