
# When I click "link"

## Step Definition

```gherkin
When (I|we)* click "([^"]*)?"
```

## Description

This step definition functions as a command to click a link, ensuring correct navigation to the expected page. It allows you to define the step for clicking the link by its text.

The match is case-sensitive and covers the whole text, so `When I click "Read more"` does not click "Read more about us". White space around the text and inside it, the way a template prints it, does not count.

When no link or button has that whole text, the step looks for one by its accessible name (an `aria-label`), then for a menu item, a tab or an option (`role="menuitem"`, `"tab"`, `"option"`), then for a link or a button that holds an element with that whole text (a card link whose title is "Laptop Pro" and that also holds a label and a price). The first visible match is clicked, so a hidden copy in a closed menu or a desktop menu kept in a phone's page is passed over. The step waits up to 30 seconds for a match to show. When nothing has that name, or every match is hidden, it fails with what it looked for, the page and a hint.

## Example

```gherkin
When I click "Contact Us"
```

## More examples

<!-- generated: extended-examples -->

### Example 1

```gherkin
When I click "About"
   Then I should be on "/about"
```

### Example 2

```gherkin
When I click "Read more"
   And I wait for AJAX to finish
```

### Example 3

```gherkin
When we click "Contact"
   Then "<form#contact>" should be visible
```

### Example 4

```gherkin
When I click "main-nav-link" by attr
   Then I should see "Pricing"
```

