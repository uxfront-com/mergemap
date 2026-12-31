// Crème — how a brew starts.
import "./beans.js";

const { boil } = require("./kettle");

class Brew {
	pour() {
		return boil(this.water);
	}
}

const recipe = (name) =>
	import(name);

module.exports = { Brew, recipe };
