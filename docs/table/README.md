# Exploring a result table

Click a heading to sort, use its filter icon to narrow the results, or right-click a cell to work with that value. Filter chips stay above the table. Column headings show sort direction and priority. Open **Sort** to see the full order, including hidden columns. Open **Explore** when you want distributions or column controls.

![Five selected fares, their statistics and the optional Explore panel](active.png)

## Try it in Trip explorer

1. Open **Filter**, choose **Fare**, and pick a bar or enter a range. The count updates before you apply. Both ends of a range are included.
2. Add **Drop-off ZIP**. Search the loaded values, choose several, or enter a code missing from the preview. **Match all** requires every rule. **Match any** accepts any one rule. Multiple values within one inclusion rule are alternatives.
3. Open **Sort**, select **Add sort**, choose **Fare** and **Highest first**, then add **Distance** and **Lowest first**. Use the up arrow to move a priority. To keep filters and restore the default order, choose **Clear custom sort** and then **Apply sort**. Clicking a heading replaces custom priorities, reverses direction on the next click, then restores the default.
4. Click a rule to edit it. Pause and resume it to compare results without retyping values. Use × to remove it or **Reset** to clear the rules and sort order. Escape cancels the open editor.

For a date column, choose **between** to open the same [range calendar](filter.png) used by the workspace. Pick both days or choose **Type dates**, then apply the filter. The calendar opens near the loaded dates and lets you select days outside the preview.

[See the column menu](menu.png).

## Filter a Genie answer

Choose **Filter** above an answer table. The editor takes the place of the result heading. Press Enter to apply or Escape to cancel. Select the condition to edit it or × to clear it. Click a column heading to sort.

These changes affect only the rows Genie returned for that answer. **Partial** means the original query has more rows. The source view and the context for your next question stay unchanged.

Choose **Open result in workspace** (↗) for multiple conditions, sort priorities, distributions or column controls. **Back to conversation** keeps the table changes and returns to the same answer. Open **Result details** (…) for the SQL and, when available, a full CSV download. The download reruns the original query.

## Where controls open

| Task                                      | Surface                         | Behavior                                                                                     |
| ----------------------------------------- | ------------------------------- | -------------------------------------------------------------------------------------------- |
| Edit one rule, choose a date or sort rows | Popover beside the control      | The table stays in place. Apply commits the edit. Escape closes the innermost popup.         |
| Compare values or arrange columns         | Explore panel beside the result | The panel stays open as you work. Column filter buttons take you to the corresponding field. |
| Ask follow-up questions across views      | Genie sidebar                   | The conversation stays available while you navigate the workspace.                           |
| Inspect a trip and its comments           | Right-side detail sheet         | The record has its own link and focused space for reading and writing.                       |
| Confirm a consequential action            | Modal dialog                    | Finish or cancel the decision before returning to the workspace.                             |

## Explore a column

Open **Explore → Values** and choose a column to see its distribution beside the table. You can switch to **Columns** and back without losing an unfinished filter. On narrow screens the panel sits above the rows. Pick a bar to fill in a range, or search a text column and select values. In preview mode, check the match count before choosing **Apply filter**. Escape closes the panel.

Each field counts loaded rows that satisfy the other enabled filters. For example, with a fare range and a pickup ZIP selected, opening **Fare** shows the fares available for that ZIP. In full query mode the loaded rows may already be restricted by the warehouse query. Pause a rule to bring those alternatives back.

Open **Explore → Columns** to show, hide, move or pin columns. Pins stay on the left while space permits. Drag a header edge to resize, double-click it to fit again, or enter a width under **Column widths**. **Reset columns** restores the original layout. Column changes and selections stay with the current table and are absent from shared links.

## Work directly with cells

- Right-click a value or select it and open **Cell actions** to include, exclude or explore that value. A route offers separate actions for pickup and drop-off. New rules follow the current **Match all** or **Match any** setting.
- Drag across cells or Shift-click the opposite corner. On touch, tap a cell, choose **Select range**, then tap the last cell.
- With a keyboard, Tab to **Select table cells**, press Enter and move with the arrow keys. Hold Shift to extend. Shift+F10 opens actions. Ctrl or Command with A selects the whole result, including rows outside the viewport.
- Use the copy button or press Ctrl or Command with C to paste a rectangle into a spreadsheet. Numbers retain source precision. Combined routes copy as displayed.
- Select one cell to see its column and value in the bottom bar. Open the value to inspect the full source text. Select several fares to see their sum, average, minimum and maximum. For a selection across columns, open **Statistics** to compare each measure in its own units. Empty cells are excluded from calculations.

[Compare statistics across columns](statistics.png) or [see Explore on a phone](mobile.png).

## Which rows are included?

| Control                        | What happens                                                                                                                                                                                                                                                                                                                                    |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Workspace dates and pickup ZIP | Set the scope shared by the app.                                                                                                                                                                                                                                                                                                                |
| **Sort → Default order**       | Chooses which trips the warehouse returns first for local exploration. In full-query mode it breaks ties after custom sorting. Changing it reloads trips when you apply the sort.                                                                                                                                                               |
| **Filter** and **Sort**        | Initially work on the loaded preview, including rows outside the visible window. A zero count can miss trips beyond the limit. Suggestions, counts and distributions describe loaded rows.                                                                                                                                                      |
| **Apply filters to all trips** | The action reads **Sort all trips** or **Filter and sort all trips** when a custom sort is active. It applies the rules within the workspace scope **before** the 10,000-row limit. Subsequent changes in this mode request a full query. The result can still be capped. **Use loaded trips** reloads the base rows and keeps the rules local. |
| Genie result tables            | Operate independently on each returned result. Downloading the original query result does not apply local rules.                                                                                                                                                                                                                                |

Trip rules travel in the page URL and browser history. Saved workspace views keep their existing date and ZIP scope. Share a trip link only if its filter values are suitable to share. Table rules do not change charts, maps or Genie prompts.

Trip dates filter by calendar day and sort by timestamp. Numeric comparisons use raw values even when the cell rounds them. ZIP codes remain text. Genie uses the SQL column type for filtering, sorting and selection statistics. It treats columns with missing or unsupported types as text. Empty values sort last.

## Three layouts considered

The app combines the toolbar and header shortcuts with an optional panel. Docking it keeps selected cells visible while you adjust a filter. A floating panel would preserve table width but could cover the values you are comparing.

![Toolbar and chips, per-column inputs, and a persistent side panel compared on identical rows](options.png)

| Layout                         | Best fit                                                    | Tradeoff                                                                       |
| ------------------------------ | ----------------------------------------------------------- | ------------------------------------------------------------------------------ |
| **Toolbar and editable rules** | Mixed desktop and phone use, occasional exploration         | One extra step to edit a condition                                             |
| Inputs under headers           | Repeated data checks on a few familiar columns              | Every column costs vertical space and horizontal scrolling hides active inputs |
| Persistent side panel          | Analysts adjusting many related facets throughout a session | Takes width from records and competes with the inspector and Genie             |

## How other tools informed the design

| Reference                                                                                    | Useful precedent                                                             | Choice here                                                                                                      |
| -------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| [Databricks notebook results](https://docs.databricks.com/aws/en/notebooks/notebook-outputs) | Column and value filtering, truncated-result notices and full-data filtering | Keep scope next to the rules. Offer the same trip rules before the limit without asking users to rewrite SQL.    |
| [AG Grid](https://www.ag-grid.com/javascript-data-grid/filtering/)                           | Different filter editors for text, dates, numbers and sets                   | Show relevant operators, units, ranges and searchable values only for the field being edited.                    |
| [TanStack Table](https://tanstack.com/table/v8/docs/api/features/column-faceting)            | Unique value counts and numeric bounds for custom controls                   | Use counts and clickable distributions. Explore excludes the current column’s rules when counting loaded values. |
| [MUI X](https://mui.com/x/react-data-grid/sorting/)                                          | Header sorting, ordered criteria and modifier-key shortcuts                  | Expose numbered priorities and explicit reordering so phone and keyboard users need no hidden gesture.           |
| [Notion databases](https://www.notion.com/help/views-filters-and-sorts)                      | Visible conditions, configurable ordering and advanced groups                | Keep a single all/any choice. Nested groups and saved table-specific views remain outside this implementation.   |

This is a design comparison against documented interactions. The app retains its Effect UI virtual grid, record inspector and comment loading. No additional grid dependency is required.
