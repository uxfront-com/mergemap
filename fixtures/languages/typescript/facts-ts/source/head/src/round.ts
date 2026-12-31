// Arrondi à deux décimales — to the cent.
export function round(value: number): number {
	return Math.round(value * 100) / 100;
}
