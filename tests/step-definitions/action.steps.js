'use strict';

// All "do an action" step definitions live here:
// press, click (text / attr / row / link follow), and file attach.

const { When } = require('@cucumber/cucumber');
const { buildSelector, failure, friendly, humanize, readUntil, resolveAssetFile, registeredNameHint, ELEMENT_LOOKUP_MS } = require('./varbase-e2e');

// Wrap a Playwright action with a friendlier error pointing at the
// failing locator + Gherkin step. Pass `label` describing the step
// ("press button", "click link", ...) and the user-supplied target.
async function actOrExplain(label, target, fn, registryHint) {
  try {
    await fn();
  } catch (e) {
    const msg = (e.message || '').split('\n')[0];
    throw friendly(
      `Failed to ${label} "${target}".\n` +
      `  ${msg}\n` +
      `  Hints:\n` +
      (registryHint ? `    - ${registryHint}\n` : '') +
      `    - Check the visible text matches exactly (case-sensitive).\n` +
      `    - Use the "by attr" variant if the element has no readable text.\n` +
      `    - Use "wait for ... to appear" if the element renders late.`
    );
  }
}

// What a press or a click step says when it was given a name of the selector
// registry: the bare-name click and the element click read a selector.
function clickRegistryHint(world, name) {
  return registeredNameHint(world, name, {
    bare: 'I click {name}',
    withSelector: (selector) => `I click on the element "${selector}"`,
  });
}

// The whole text of a link or a button as a person reads it. A template that
// prints the text on its own line (`<a>\n  <span>Products</span>\n</a>`, the
// way Drupal's menus do) gives the element white space around its text, and
// a long label can break across lines: both still match, the text itself is
// matched whole and literally.
function wholeText(text) {
  const words = String(text).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
  return new RegExp('^\\s*' + words + '\\s*$');
}

// The roles a person clicks by their text beside links and buttons: the items
// of a menu, the tabs of a tab list and the options of a list box, as most UI
// libraries draw them (`<div role="menuitem">`).
const ITEM_ROLES = ['menuitem', 'menuitemcheckbox', 'menuitemradio', 'tab', 'option'];

const BUTTONS = 'button, input[type="button"], input[type="submit"], input[type="reset"], [role="button"]';
const LINKS_AND_BUTTONS = 'a, button, [role="button"], [role="link"], input[type="button"], input[type="submit"]';

// The element a person means by a name, looked for in turn: by its text, by
// its accessible name (an aria-label, hidden text left out), an item of a menu,
// a tab or an option, then a link or a button that holds an element with that
// whole text (a card whose link also holds a label and a price).
function pressCandidates(page, name) {
  return [
    page.getByRole('button', { name, exact: true }),
    page.locator(BUTTONS).filter({ hasText: wholeText(name) }),
    page.getByRole('link', { name, exact: true }),
    page.locator('a').filter({ hasText: wholeText(name) }),
    ...ITEM_ROLES.map((role) => page.getByRole(role, { name, exact: true })),
    page.locator(LINKS_AND_BUTTONS).filter({ has: page.getByText(name, { exact: true }) }),
  ];
}

function clickCandidates(page, name) {
  return [
    page.locator(LINKS_AND_BUTTONS).filter({ hasText: wholeText(name) }),
    page.getByRole('link', { name, exact: true }),
    page.getByRole('button', { name, exact: true }),
    ...ITEM_ROLES.map((role) => page.getByRole(role, { name, exact: true })),
    page.locator(LINKS_AND_BUTTONS).filter({ has: page.getByText(name, { exact: true }) }),
  ];
}

// How long "I press" gives the pointer click, and a match that stays hidden,
// before it clicks in the page (see clickVisible).
const PRESS_IN_PAGE_MS = 10000;

// Click the first visible element of the first group that has one, waiting up
// to ELEMENT_LOOKUP_MS for any of them to show. A hidden match (the copy of a
// link in a closed menu, the original of a button that Gin's sticky bar
// clones) is passed over. Fails with what was looked for, the page and a hint:
// nothing has that name, or every match is hidden.
//
// `inPage` is for "I press": when a fixed-position overlay (a chat widget, a
// sticky action bar) keeps the pointer off the button, or every match stays
// hidden, the click is dispatched in the page after 10 seconds, so the
// button's handlers (a form submit included) still fire. A hidden button
// pressed that way prints a warning: a person could not press it.
async function clickVisible(world, name, candidates, what, options) {
  const page = world.page;
  const o = options || {};
  if (!name || !String(name).trim()) {
    throw failure(page, `Could not ${what} "": the step names nothing.`, { hint: 'write the text of the button or the link between the quotes.' });
  }
  const groups = candidates(page, name);
  const all = groups.reduce((one, other) => one.or(other));
  // A hidden button or link of that text, the one "I press" may press in the page.
  const pressable = o.inPage ? page.locator(`${BUTTONS}, a`).filter({ hasText: wholeText(name) }).first() : null;
  const started = Date.now();
  const read = async () => {
    if (await all.filter({ visible: true }).count() > 0) return 'visible';
    if (pressable && await pressable.count() > 0) return 'pressable';
    return await all.count() > 0 ? 'hidden' : 'missing';
  };
  const done = (s) => s === 'visible' || (s === 'pressable' && Date.now() - started >= PRESS_IN_PAGE_MS);
  const state = await readUntil(read, done, ELEMENT_LOOKUP_MS);
  if (state === 'pressable') {
    console.warn(`\x1b[33m[varbase-e2e] I ${what} "${name}": the button is on the page but hidden, so it was pressed in the page. Open what holds it first (a menu, a collapsed section): a person cannot press it.\x1b[0m`);
    await pressable.evaluate((el) => el.click(), null, { timeout: 5000 });
    return;
  }
  if (state === 'hidden') {
    const found = await all.count();
    throw failure(page, `Could not ${what} "${name}": the page has ${found === 1 ? 'an element' : `${found} elements`} with that name, but none is visible.`, {
      hint: o.registryHint || 'an element in a closed menu, a collapsed section or a tab that is not open shows once that is opened; press or click what opens it first.',
    });
  }
  if (state !== 'visible') {
    throw failure(page, `Could not ${what} "${name}": no ${o.noun || 'link, button, menu item, tab or option with that name'} is on the page.`, {
      hint: o.registryHint || 'check the text a person reads on it, letter case included; use the "by attr" form for an element with no readable name, or "wait for … to appear" when it renders late.',
    });
  }
  let target = all.filter({ visible: true }).first();
  for (const group of groups) {
    const visible = group.filter({ visible: true });
    if (await visible.count() > 0) { target = visible.first(); break; }
  }
  const left = Math.max(5000, ELEMENT_LOOKUP_MS - (Date.now() - started));
  try {
    await target.click({ timeout: o.inPage ? Math.min(left, PRESS_IN_PAGE_MS) : left });
  } catch (e) {
    if (o.inPage) {
      try {
        await target.evaluate((el) => el.click(), null, { timeout: 5000 });
        return;
      } catch { /* the reason of the pointer click is the one to report */ }
    }
    throw failure(page, `Could not ${what} "${name}": ${humanize(e)}.`, {
      hint: o.registryHint || 'wait for what the click needs first; an element on top of it (a banner, a dialog) has to be closed.',
    });
  }
}

// ---------------------------------------------------------------------------
// Press / click — by visible text
// ---------------------------------------------------------------------------

/**
 * Press a button, submit input, or link by its visible text.
 *
 * Looks, in turn, for a button by its accessible name (an icon button named
 * by its aria-label; hidden text inside a button left out), a button by its
 * text, a link, a menu item, a tab or an option, then a link or a button that
 * holds an element with that whole text (a card). A button wins over a link of
 * the same name, and the first visible match is pressed: a hidden copy in a
 * closed menu is passed over. Waits up to 30 seconds for a match. A button
 * that an overlay covers, or that stays hidden, is pressed in the page after
 * 10 seconds; a hidden one prints a warning.
 *
 * Example #1: When I press "Log In"
 * Example #2: And I press the "Log In" button
 * Example #3: And I press the "Save as" button
 * Example #4: When we press "Submit"
 * Example #5: And press "Cancel"
 *
 */
When(/^(I |we )*press( the)* "([^"]*)?"( button)*$/, async function (pronounCase, theCase, element, buttonCase) {
  await clickVisible(this, element, pressCandidates, 'press', { registryHint: clickRegistryHint(this, element), inPage: true });
});

/**
 * Press a button by its attribute (id, class, name, placeholder, data-*).
 *
 * Example #1: When I press "btn-pressid" by attr
 * Example #2: When I press "btn-pressid" by attribute
 * Example #3: And I press "Your full name" by "placeholder" attribute
 * Example #4: And I press "Your full name" by its "placeholder" attribute
 * Example #5: And I press "save-name" by "data-selector" attr
 *
 */
When(/^(I |we )*press "([^"]*)?" by( its)*(?: "([^"]*)?")* (attribute|attr)$/, async function (pronounCase, attrValue, itsCase, attr, attrWord) {
  await clickVisible(this, attrValue, (page) => [page.locator(buildSelector(attrValue, attr))], 'press', { noun: 'element with that attribute' });
});

/**
 * Click a link or button by its visible text.
 *
 * Looks, in turn, for a link or a button by its text, by its accessible name
 * (an aria-label), a menu item, a tab or an option, then a link or a button
 * that holds an element with that whole text (a card whose link also holds a
 * label and a price). The first visible match is clicked: a hidden copy in a
 * closed menu is passed over. Waits up to 30 seconds for a match to show.
 *
 * Example #1: When I click "Contact Us"
 * Example #2: And I click "aboutUs"
 * Example #3: When we click "Read more"
 * Example #4: And click "Home"
 *
 */
When(/^(I |we )*click "([^"]*)?"$/, async function (pronounCase, item) {
  await clickVisible(this, item, clickCandidates, 'click', { registryHint: clickRegistryHint(this, item) });
});

/**
 * Click a link or button by its attribute (id, class, name, data-*).
 *
 * Example #1: When I click "#about-us-id" by attr
 * Example #2: When I click "data-selector-about" by attribute
 * Example #3: And I click "about-us-css" by "class" attr
 * Example #4: And I click "about-us-id" by its "id" attribute
 *
 */
When(/^(I |we )*click "([^"]*)?" by( its)*(?: "([^"]*)?")* (attribute|attr)$/, async function (pronounCase, attrValue, itsCase, attr, attrWord) {
  await clickVisible(this, attrValue, (page) => [page.locator(buildSelector(attrValue, attr))], 'click', { noun: 'element with that attribute' });
});

/**
 * Click a clickable element inside a table row identified by text.
 *
 * Example #1: When I click "Edit" in the "John Smith" row
 * Example #2: When I click "Delete" in the "Product A" row
 * Example #3: When we click "View Details" in the "Order #12345" row
 * Example #4: And I click "Download" in the "Report 2024" row
 *
 */
When(/^(I |we )*click "([^"]*)?" in( the)* "([^"]*)?" row$/, async function (pronounCase, clickText, theCase, rowIdentifier) {
  const esc = clickText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const row = this.page.locator('tr').filter({ hasText: rowIdentifier }).first();
  const clickable = row.locator('a, button, [role="button"], input[type="submit"], input[type="button"]')
    .filter({ hasText: new RegExp('^' + esc + '$') });
  if (await clickable.count() > 0) {
    await clickable.first().click();
  } else {
    await row.getByText(clickText, { exact: true }).first().click();
  }
});

/**
 * Follow a link by its visible text.
 * Uses Playwright's accessibility-first `getByRole('link', { name })` with a
 * text-match fallback.
 *
 * Example #1: When I follow "Contact Us"
 * Example #2: When I follow "About"
 * Example #3: When we follow "Home"
 * Example #4: And follow "Read more"
 * Example #5: When I follow "Documentation"
 * Example #6: When we follow "Sign in"
 * Example #7: When I follow "Log out"
 * Example #8: When I follow "Download report"
 * Example #9: And I follow "Previous"
 * Example #10: When I follow "Next"
 */
When(/^(I |we )*follow "([^"]*)"$/, async function (pronounCase, link) {
  const esc = link.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const page = this.page;
  await actOrExplain('follow link', link, async () => {
    const loc = page.getByRole('link', { name: link, exact: true }).or(
      page.locator('a').filter({ hasText: new RegExp('^' + esc + '$') })
    ).first();
    await loc.click();
  });
});

/**
 * Attach a file from tests/assets/ to a file input.
 *
 * A file name is looked for in the project's `tests/assets/`
 * (`this.assetsFolder`), then as written from the project root; a file that
 * is in neither fails with the paths tried. The target selector must address
 * an `<input type="file">`.
 *
 * Example #1: When I attach the file "profile-icon.jpg" to "#profile-icon-upload"
 * Example #2: When we attach file "resume.pdf" to "#resume"
 * Example #3: And I attach the file "logo.svg" to "input[name=logo]"
 * Example #4: When I attach file "report-2026-q1.csv" to "[data-testid=csv-upload]"
 * Example #5: Given I am on "/upload"
 *               When I attach the file "video.mp4" to "#video-input"
 *               And I press "Upload"
 *               Then I should see "Upload complete"
 *
 */
When(/^(I |we )*attach( the)* file "([^"]*)?" to "([^"]*)?"$/, async function (pronounCase, theCase, fileName, element) {
  await this.page.locator(element).setInputFiles(resolveAssetFile(this, fileName));
});
