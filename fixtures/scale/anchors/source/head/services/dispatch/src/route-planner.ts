import { distanceBetween } from "./geometry";
import type { Depot, Parcel, Route, Stop, Vehicle } from "./model";
import { loadLimits } from "./vehicle-limits";

/** How a plan was cut short, when it was. */
export type PlanWarning =
	| { kind: "over-capacity"; parcelId: string }
	| { kind: "outside-window"; parcelId: string; arrival: number }
	| { kind: "unreachable"; parcelId: string };

export interface Plan {
	routes: Array<Route>;
	unassigned: Array<Parcel>;
	warnings: Array<PlanWarning>;
}

export interface PlanOptions {
	/** Minutes after midnight at which vehicles leave the depot. */
	departure: number;
	/** Minutes a driver spends at each stop. */
	handling: number;
	/** The average speed between stops, in kilometres an hour. */
	speed: number;
}

const defaults: PlanOptions = { departure: 8 * 60, handling: 4, speed: 32 };

/** Minutes to drive a distance in kilometres. */
function driveTime(kilometres: number, speed: number): number {
	return (kilometres / speed) * 60;
}

function emptyRoute(vehicle: Vehicle, depot: Depot, departure: number): Route {
	return {
		vehicleId: vehicle.id,
		stops: [],
		load: 0,
		position: depot.position,
		clock: departure,
	};
}

/** The parcel nearest to where a route now stands, or nothing when none is left. */
function nearest(route: Route, parcels: Array<Parcel>): Parcel | undefined {
	let best: Parcel | undefined;
	let bestDistance = Number.POSITIVE_INFINITY;
	for (const parcel of parcels) {
		const distance = distanceBetween(route.position, parcel.destination);
		if (distance < bestDistance) {
			best = parcel;
			bestDistance = distance;
		}
	}
	return best;
}

function remove<T>(items: Array<T>, item: T): void {
	const index = items.indexOf(item);
	if (index !== -1) {
		items.splice(index, 1);
	}
}

/**
 * Adds a parcel to a route as its next stop, or says why it can't be added.
 *
 * A parcel has to fit the vehicle and arrive inside its delivery window. A driver who arrives
 * early waits for the window to open.
 */
function tryAssign(
	route: Route,
	parcel: Parcel,
	vehicle: Vehicle,
	options: PlanOptions,
): PlanWarning | undefined {
	const limits = loadLimits(vehicle);
	if (route.load + parcel.weight > limits.maxLoad) {
		return { kind: "over-capacity", parcelId: parcel.id };
	}

	const distance = distanceBetween(route.position, parcel.destination);
	const arrival = route.clock + driveTime(distance, options.speed);
	if (arrival > parcel.window.end) {
		return { kind: "outside-window", parcelId: parcel.id, arrival };
	}

	const start = Math.max(arrival, parcel.window.start);
	const stop: Stop = { parcelId: parcel.id, arrival: start, position: parcel.destination };
	route.stops.push(stop);
	route.load += parcel.weight;
	route.position = parcel.destination;
	route.clock = start + options.handling;
	return undefined;
}

/** Fills one vehicle's route with the nearest parcels it can still take. */
function fill(
	route: Route,
	vehicle: Vehicle,
	pending: Array<Parcel>,
	options: PlanOptions,
): Array<PlanWarning> {
	const warnings: Array<PlanWarning> = [];
	const candidates = [...pending];
	while (candidates.length > 0) {
		const parcel = nearest(route, candidates);
		if (parcel === undefined) {
			break;
		}
		remove(candidates, parcel);
		const warning = tryAssign(route, parcel, vehicle, options);
		if (warning === undefined) {
			remove(pending, parcel);
		} else {
			warnings.push(warning);
		}
	}
	return warnings;
}

/** Whether a depot can reach a parcel's destination at all. */
function isReachable(depot: Depot, parcel: Parcel): boolean {
	return distanceBetween(depot.position, parcel.destination) <= depot.radius;
}

/**
 * Plans one day's routes from a depot. Each vehicle takes the nearest parcel it can still
 * deliver, until none fits. What no vehicle takes is returned as unassigned.
 */
export function planRoutes(
	depot: Depot,
	vehicles: Array<Vehicle>,
	parcels: Array<Parcel>,
	overrides: Partial<PlanOptions> = {},
): Plan {
	const options = { ...defaults, ...overrides };
	const warnings: Array<PlanWarning> = [];
	const pending: Array<Parcel> = [];
	for (const parcel of parcels) {
		if (isReachable(depot, parcel)) {
			pending.push(parcel);
		} else {
			warnings.push({ kind: "unreachable", parcelId: parcel.id });
		}
	}
	// Heavy parcels go first, so a light one never takes the last place a heavy one needs.
	pending.sort((a, b) => b.weight - a.weight);

	const routes = vehicles.map((vehicle) => {
		const route = emptyRoute(vehicle, depot, options.departure);
		warnings.push(...fill(route, vehicle, pending, options));
		return route;
	});

	return { routes: routes.filter((route) => route.stops.length > 0), unassigned: pending, warnings };
}
