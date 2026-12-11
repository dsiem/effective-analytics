# Effect UI controls

Use `@effective-analytics/ui-controls` to add labeled fields, selects, calendars, and icons
to an Effect UI app. Import `@effective-analytics/ui-controls/styles.css` and put
`data-analytics-ui` on the containing element. The `light` and `dark` attribute
values select a palette. Table and Workbench styles already include these controls.

## Install the controls

Inside this workspace, declare `@effective-analytics/ui-controls` as a `workspace:*`
dependency and install `effect@4.2.1`. For a separate app, build the archive
from the repository root.

```sh
pnpm install --frozen-lockfile
pnpm --filter @effective-analytics/ui-controls pack --out "$PWD/ui-controls.tgz"
```

Copy `ui-controls.tgz` to your app and install it alongside Effect.

```sh
pnpm add effect@4.2.1 ./ui-controls.tgz
```

## Add a dropdown

Use `selectField` for a record of values and labels. Use `selectOptions` for
ordered pairs such as version numbers, which JavaScript sorts when used as
object keys. Both use the same keyboard controls and styling. Pass a distinct
`key` when the same field appears more than once in a component.

```ts
import { selectOptions } from "@effective-analytics/ui-controls";

selectOptions(
  h,
  "Version",
  version,
  [
    ["", "All versions"],
    ["2", "Version 2"],
    ["1", "Version 1"],
  ],
  (value) => VersionChanged({ value }),
);
```

## Search a list of options

Use `searchablePicker` when a filter has many possible values. The button
keeps showing the selected label while the user searches. Opening the picker
moves focus to the search input. The arrow keys move through the results,
Enter selects an option, and Escape closes the picker.

```ts
import { searchablePicker } from "@effective-analytics/ui-controls";

searchablePicker(h, {
  id: "warehouse",
  label: "Warehouse",
  placeholder: "Choose a warehouse",
  selected: model.warehouse,
  query: model.query,
  results: {
    kind: "ready",
    items: warehouses.filter(({ label }) =>
      label.toLowerCase().includes(model.query.toLowerCase()),
    ),
  },
  onQueryChange: (query) => SearchWarehouses({ query }),
  onSelect: (item) => SelectWarehouse({ item }),
});
```

Give each option a unique string `value` and a display `label`. Store the
selected option separately from the query so its label remains available
when the next result set omits it. For remote search, pass
`{ kind: "loading" }` while the current query is in flight,
`{ kind: "error", message }` if it fails, or `{ kind: "ready", items }`
when it finishes. An empty array displays “No matching options.”
The host owns request cancellation or ignoring results for an older query.

## Show help and validation messages

Pass `help` and `error` strings to a field, picker, or date control. The
control displays the text and associates it with the input or trigger.
While an error is present the control exposes `aria-invalid="true"`.
For `selectField` and `selectOptions`, pass `{ id, help, error }` as the
last argument. Each field needs a unique ID.

For `dateRangeField`, use `errors: { from, to }` when the correction
applies to a specific endpoint. The closed range shows the correction.
Opening **Type dates** also associates it with the affected input.

## Add a date field

Import `dateField` and `CalendarRange` from `@effective-analytics/ui-controls` for
a date input with a calendar. Pass the current input string as `value` and
handle edits, selections, and clears through `onInput`. Use
`CalendarRange.Bounded({ minDate, maxDate })` to restrict the calendar to an
inclusive range of `YYYY-MM-DD` dates. `CalendarRange.Unbounded()` allows any
date, and `CalendarRange.Unavailable()` disables the calendar trigger.

## Add a date range field

Use `dateRangeField` to show a selected range in one control. The popup opens
to a calendar and has a **Type dates** action for exact entry.

```ts
import {
  CalendarRange,
  dateRangeField,
} from "@effective-analytics/ui-controls";

dateRangeField(h, {
  id: "received-dates",
  label: "Received dates",
  value: draft.received,
  bounds: CalendarRange.Bounded({
    minDate: "2026-03-01",
    maxDate: "2026-03-31",
  }),
  onInput: (update) => ChangedReceived(update),
});
```

Keep `value` as a pair of strings named `from` and `to`. Merge each update into
your latest draft. Typing updates one endpoint and preserves the raw text.
Picking or clearing a range updates both endpoints together. An empty string
leaves that endpoint open. Validate the draft when the user applies the filter.

Give each field a unique `id`. Set `fromLabel` and `toLabel` to override **Start
date** and **End date**, or set `locale` to change the date format and calendar
labels. `CalendarRange.Unbounded()` allows any day.
`CalendarRange.Unavailable()` opens typed entry directly.

## Use your own date field markup

`dateField` renders the public `DateControl` from
`@effective-analytics/ui-controls`. Both preserve incomplete edits as text. A picked
day emits an ISO date. Clearing emits an empty string. Set `locale` for calendar
names and `monthLabel` for the month input.

For example, put the clear action next to the input and reuse the default
calendar. Call `popup` on every render. It manages the portal and returns
focus to the trigger when the calendar closes.

```ts
import {
  CalendarRange,
  DateControl,
  dateCalendar,
} from "@effective-analytics/ui-controls";

DateControl(h, {
  props: {
    id: "as-of",
    calendarLabel: "Choose stock date",
    value: draft.date,
    bounds: CalendarRange.Unbounded(),
  },
  onEmit: { Changed: ({ value }) => ChangedDate({ value }) },
  view: (date) =>
    h.section.children(
      date.label(h.label).children("Stock date"),
      date.input(h.input),
      date.trigger(h.button).children("Choose"),
      date.clear(h.button).children("Clear"),
      date.popup(h, h.div.class("wb-date-popup"), (calendar) => [
        dateCalendar(h, calendar),
      ]),
    ),
});
```

For complete control, render the supplied calendar parts yourself. The
[default view](src/date-field.ts) shows how to attach the grid, cells, days
and navigation buttons. These parts carry the keyboard and accessibility
behavior even if you omit both stylesheets.
