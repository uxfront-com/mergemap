import type { Stop } from "../../dispatch/src/model";
import type { Subscriber, TrackingEvent } from "./events";

const subscribers = new Map<string, Set<Subscriber>>();

/** Subscribes to one parcel's events, and returns how to stop. */
export function subscribe(parcelId: string, subscriber: Subscriber): () => void {
	const set = subscribers.get(parcelId) ?? new Set<Subscriber>();
	set.add(subscriber);
	subscribers.set(parcelId, set);
	return () => {
		set.delete(subscriber);
	};
}

/**
 * Tells a parcel's subscribers that its driver is on the way. The estimate is the planned
 * arrival, and a later plan for the same parcel publishes a new one.
 */
export function publishPlanned(stop: Stop, plannedAt: Date): void {
	const event: TrackingEvent = { kind: "planned", parcelId: stop.parcelId, at: plannedAt };
	for (const subscriber of subscribers.get(stop.parcelId) ?? []) {
		subscriber({ ...event, estimate: stop.arrival });
	}
}

export function subscriberCount(parcelId: string): number {
	return subscribers.get(parcelId)?.size ?? 0;
}
