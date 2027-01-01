import { expect } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

/** The key that goes to the next control. Safari on a Mac reaches buttons and links with Option. */
export const tabKey = (page: Page): string =>
	page.context().browser()?.browserType().name() === "webkit" && process.platform === "darwin"
		? "Alt+Tab"
		: "Tab";

/** Presses Tab until something has the focus. A person who can't see how far would give up. */
export const tabTo = (page: Page, target: Locator, most = 40): Promise<void> =>
	pressTo(page, target, tabKey(page), most);

/** Presses Tab with Shift until something before the focus has it. */
export const goBackTo = (page: Page, target: Locator, most = 40): Promise<void> =>
	pressTo(page, target, `Shift+${tabKey(page)}`, most);

async function pressTo(page: Page, target: Locator, key: string, most: number): Promise<void> {
	for (let presses = 0; presses < most; presses += 1) {
		if (await target.evaluate((element) => element === document.activeElement).catch(() => false)) {
			return;
		}
		await page.keyboard.press(key);
	}
	await expect(target).toBeFocused();
}
