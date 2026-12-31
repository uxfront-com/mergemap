// Café — what a till knows.
import { round } from "./round";

export type Price = { amount: number };

export interface Basket {
	prices: Array<Price>;
}

export const currency = "€", label = "🛒 Basket";

export class Till {
	open = false;

	total({ prices }: Basket): number {
		return round(prices.reduce((sum, price) => sum + price.amount, 0));
	}
}

export const join = (...parts: Array<string>) =>
	parts.join("/");

export function receipt(basket: Basket): string {
	return join(label, currency, String(new Till().total(basket)));
}

declare module "till" {
	export const version: string;
}
