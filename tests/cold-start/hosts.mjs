import { subscribe } from "node:diagnostics_channel";
import { appendFileSync } from "node:fs";

// Loaded before the command, with `node --import`. It writes each host that the process connects
// to, one on a line: its name, or its address when no name was looked up.

const list = process.env.MERGEMAP_COLD_HOSTS;
if (!list) {
	throw new Error("MERGEMAP_COLD_HOSTS names the file that the hosts go in.");
}
const write = (host) => appendFileSync(list, `${host}\n`);

subscribe("net.client.socket", ({ socket }) => {
	let isNamed = false;
	socket.on("lookup", (_error, _address, _family, host) => {
		isNamed = true;
		write(host);
	});
	socket.on("connectionAttempt", (address) => {
		if (!isNamed) {
			write(address);
		}
	});
});
