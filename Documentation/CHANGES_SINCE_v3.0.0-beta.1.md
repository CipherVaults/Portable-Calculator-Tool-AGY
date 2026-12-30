# Changes since 3.0 Beta 1

These changes are on the development branch. For the published build and its known limits, see [3.0 Beta 1](RELEASE_NOTES_v3.0.0-beta.1.md).

## December 30 development checkpoint

### Copying results and measuring a spread

- Standard and Units protect a decimal when you copy it into a language that uses a dot to group thousands. For example, 13 ÷ 8 still shows **1.625**. Ordinary Copy puts **1.6250** on the clipboard so that pasting it as kilometres in German gives 1,625 metres. The separate canonical copy in Units keeps the original digits.
- Statistics keeps small variations measurable when a frequency is tiny or an intermediate square is too large. A positive and a negative product can now cancel without erasing a much smaller contribution to the covariance. Results still have to fit in the calculator's numerical range.

### Restoring a large backup

- When a browser cannot use the background worker, the app measures the first writes and adapts the remaining writes inside the same transaction. This shortens large imports and recovery on affected browsers. A failed import still has to restore earlier notes and preserve pinned History.

### Calculate and Database

- Calculate now accepts 24 distribution functions from the catalog. You can enter a single value or a list, find a probability or work backwards to a limit. History keeps both ends of an interval and the original output registers. For discrete distributions, reopening a result keeps the selected outcome even when the displayed probability rounds to a nearby step.
- With three fixed decimal places, displaying 10 ÷ 3 as 3.333 still lets you multiply the original answer by 3 to get 10. Choose Rnd to use the displayed precision in the next calculation and get 9.999 instead. RndFix lets you specify the places explicitly. Saved calculations retain the rounding choice.
- In Database, OK and EXE act on the selected control. Unfinished edits survive redraws and reloads. BACK cancels an edit before leaving. SHIFT + EXE no longer runs a calculation hidden behind another app.

### Saving and reusing work

- Opening a saved matrix or vector now keeps unfinished work, including hidden cells, operation choices and pasted row-reduction data. When five drafts are waiting, you can choose one to discard or press BACK to cancel the recall.
- Use the arrow keys to reach Matrix controls from the grid. OK opens the register list and BACK closes it. The first cell still accepts typing immediately.
- Sending a table to Spreadsheet preserves an unfinished cell outside the incoming range. You can also keep typing while the transfer finishes.
- Different questions with the same answer can now appear separately in History. Reopening a Percentage question in any of its eight forms no longer saves an unwanted extra copy. Cancel the link to the original row to start an independent calculation.
- Long saved answers can include an exponent or more probabilities than the preview can show. Row Copy and the CSV result column use the full saved text. The twelve manuals explain the ellipsis and the limits of older records.
- After recalculating a saved equation, History closes so you can reach Edit. A late reply from another restore cannot take focus away from the newer one.

### Calendar and files

- You can choose a seven-day working week by clearing every weekend day. Rapid changes keep your last choice even if a previous check finishes late.
- Moving from a date field into the calendar keeps the selected month and keyboard focus when a delayed result arrives.
- A late Date result stays with its original inputs and calendar. It cannot overwrite a more recent answer or put a cleared entry back in History. Copy waits for the result that matches the fields on screen.
- Downloaded CSV files include a UTF-8 signature to help spreadsheet readers recognize multilingual names, notes and symbols. Use JSON for a restorable backup.

## December 27 development checkpoint

### Working through a calculation

- Edit a previous line and reuse its result. While correcting a line, the first AC clears its input without dropping the selection. Inserting a previous value preserves what you already typed.
- Keep exact results through Ans and variable reuse when possible. For example, calculate one third, then multiply by three. The answer stays 1. Clear the input after 7 and type + 1 to get 8.
- Use the sign key and parentheses to distinguish −2² from (−2)². A power applies to the intended factor in πA². The letter E in a product stays distinct from the scientific exponent key.
- Navigate nested fractions, powers and integrals with the cursor. Simplify 15/60 in steps or divide both terms by a chosen common factor.
- Store polar variables and assign a range of registers. Choose fraction, root, π and engineering display options. The catalog lets you choose a list for a function.

### Graphs, data and calculations

- Compare a graph with its table on the handheld display. Change an input directly, place a tangent, or keep the selected member of a graph family when tracing or pinning a point.
- Use expressions in more coefficient and financial fields. A supported numeric field can take 2 ÷ 3 without requiring you to substitute a rounded decimal.
- Work with rectangular matrices where the operation allows it. Resizing keeps hidden cells. Verified inverse entries, vector lengths and copied answers can retain exact forms.
- Choose a quartile method shared by Statistics and box plots. Decimal observations and frequencies retain their ordering in difficult boundary cases.
- Reuse a loan payment without silently replacing a value you edited. Enter financial dates even when a native picker is unavailable.
- Close inequality boundaries and nearly coincident roots have extra numerical checks. The calculator reports limits of finite searches. A numerical search can still miss a solution.
- Interrupted imports keep distinct recovery records even when the clock repeats. A rollback checks which entries were written and protects unrelated edits.

The [keypad review](pbs/KEYPAD_REVIEW_2026_12_27.md) separates observed behavior from incomplete proposals. The individual proposals remain under review.

## Phone layout

- History measures the height of each entry on the current page. In a long list, a button could move away from a finger during a tap. This affected actions such as **Recalculate now**.
- Date shows all six modes and Percentage shows all eight formulas as buttons above the form. Tap a different button to switch. Entries stay in place when you come back. A physical keyboard can use the arrow keys, Home and End.
- A magnifying glass opens command search on phones. At the default text size, Percentage keeps Calculate, Copy and Clear in one row wherever the labels fit.
- Date and time pickers stay inside their rows when the phone adds its own padding. This covers the target time, a custom start, Birth date and the custom holiday editor.
- Settings keeps vertical scrolling inside the panel on touch devices. Its controls have more room for a fingertip. The panel respects the space reserved for the status bar and home gesture, including when the phone turns sideways.
- **Saved** below the countdown clock shows the number of saved events. Tap it to open one or start another with **+ New**. The empty list and the name field explain how to save. Saving the first event no longer inserts a picker above the mobile form.
- Opening a saved countdown now closes the temporary list, brings the selected result into view and returns keyboard focus. The desktop side panel stays open. The list shows both times for a custom start, wraps long note titles and keeps the Open button in place while scrolling. Arabic text keeps the original order of a name such as “Signal Variation 42”.

## Percentage

- **% of total** starts with a short reading. 500 out of 7000 shows `≈ 7.14%`. The sign ≈ marks a rounded value, and results with few digits stay exact without it. Open **More digits** for the full value, up to 34 significant digits. Copy, History, the recorded steps and the transfer to Standard or Scientific keep every digit.
- A very long result uses a power of ten, so its sign, digits and size stay on one line of a phone. 10^20 out of 1 shows `1e+22%`, and 12345678901234 out of 300 shows `≈ 4.12e+12%`.
- A tiny result keeps its first digits instead of reading as zero. One out of 3,000,000 shows `≈ 0.000033%`.

## Backups and recovery

- Import checks that a Scientific session fits within its 1 MiB storage limit before replacing saved work. If the calculator exports an oversized session as a recovery file, keep the JSON. This version cannot restore that session directly from the file.
- If the calculator asks for space to finish undoing an interrupted import, free some storage and reopen the same version. Keep older versions closed until recovery finishes. Beta 1 can show a mix of old and imported values while recovery is pending.
- Before replacing a figure, the memory bank, a list or a Scientific session, the calculator checks for changes since it recorded the previous value. If it detects an edit, it stops and keeps the newer work.

## Web app updates

- Once the update is downloaded, **Try again** can finish opening the calculator or manual even if the connection drops while you close the other tabs. It briefly rechecks for a window that is still closing. If another tab stays open, the update waits and leaves its work alone.

## Manual

- The Date and Percentage chapters explain how to change modes on a phone, how to choose between two similar percentage formulas and how to save and reopen countdowns. The instructions use the actual button names in all 12 languages.
- Firefox can show the bundled PCT icon while the manual opens. This prevents a blocked request for a site icon before the reader applies your chosen finish or launcher icon.

## Scientific keys

- Hold **DEL** to keep deleting in the text field you are editing. It starts after 450 ms and removes one item about every 100 ms. Letting go, reaching the start of the text, opening a menu, or moving the cursor, the selection or the focus stops it. A tap still deletes once, and **SHIFT** then **DEL** is still **INS**. **Hold DEL to repeat**, at the end of the calculator's own Settings, turns this off.

## Database

- A search for a physical constant respects the case of its symbol. Use G for the gravitational constant and gₙ for standard gravity. Full names and element searches still ignore ASCII case.
- The LCD and the linked pane distinguish 29 exact decimals, 52 rounded representations of exact definitions and 274 measured values. Ten exact decimals previously inherited a rounding warning from an abbreviated source. A personal edit now carries its own label until you reset it.
- [Recheck the 355 archived records](SCIENTIFIC_METHODS_AND_LIMITS.md#reading-a-constant-in-database) against the published NIST fields and 66 independent calculations. The stored constants are unchanged.

## Graph & Table

- Insert several straight lines before drawing. The `ax + by + c = 0` template fills the first available row and opens another one as needed, up to 20. It leaves pending Graph and Dyna conflicts for you to resolve.
- Press **EXE** in a coefficient box to insert a line. Press **EXE** in a function row to continue to the graph. The equation stays editable. For example, `2x − 2 = 0` appears as `x = 1` and `−2y + 1 = 0` as `y = 1/2`.
- The calculator points to the coefficient that needs attention. It explains when all points satisfy the equation, when none do, and when a nonzero coefficient would round to zero. In the last case it stops before changing the equation.
- Invalid graph limits and parameter steps now reopen the relevant row and select the field to correct. The manual includes the line template, axis examples and both cases where the equation gives no single line in all 12 languages.

### Curves, tables and lists

- Hidden and empty function rows no longer leave blank columns in the table, derivative display, list picker or CSV. Hiding `y₁` leaves `y₂` in place. Its color, line style and formula survive a redraw, a change of calculator finish and a restart.
- **Intersect** and **Area between curves** use two distinct, compatible rows. Selecting the other curve swaps their positions. Hide either curve and the comparison ends. Editing a different row keeps the chosen pair.
- The two list buttons and **EXE** in the table editor now keep their full height when the screen needs to scroll. Previously, both list buttons could shrink to a zero-height click target.
- The column picker remembers the chosen column by name as the table changes. If it disappears, the calculator asks for a new selection and leaves the destination list alone. A successful copy shows the column and the list number.
- The manual shows how to hide and restore a row, compare curves and move numbers between a table and a list in all 12 languages.

### Restricted domains and close crossings

- **G-Solv** now applies both curves’ limits in either order. For `y₁ = x` and `y₂ = 0 [1,2]`, it reports no crossing. The area from 1 to 2 is 1.5. Asking for the area from −1 to 0 points out that the interval is outside the second curve. An unrelated vertical line no longer changes that decision.
- A very short common interval gets the full search grid. If two closed ranges share only an endpoint, G-Solv compares the two values there directly. A formula such as `y₁(x + 1)` still checks the input to `y₁` after the shift.
- Improved the test for overlapping curves. The parallel lines `x` and `x + 1e-12` no longer appear identical. Two roots a few billionths apart can remain separate in a narrow window. Scaling a curve by `1e-200` no longer hides sign changes just because multiplying two samples would round to zero.
- When a previous plot stays visible, the calculator now keeps it marked as busy for assistive technology until it draws the new result. A fast redraw could previously signal that an intersection was ready while the calculation was still running.
- The calculator explains out-of-range requests in all 12 languages. If a search ends without a match, the message now says that no solution was found. The manual now includes a worked example. Sampling still cannot guarantee every solution, and differences lost when values round to the same number may remain invisible.

- The LCD, linked view and History keep nearby solutions distinct when seven significant digits would make them look identical. Arabic labels keep the numbers in the order `(x, y)`.
- Use the left and right keys to step through both points and intervals. For two copies of `1/x` over `[-2,2]`, the sampled overlap excludes zero. History now records `[-2, 0)` and `(0, 2]`. An unsuccessful search also saves its outcome.
- Long History previews show the selected point and warn when the search limit was reached. **Restore original** reopens the saved selection in a list. The manual explains the brackets, extra digits and search limit in all 12 languages.

[Display and History tests](../scripts/graph-answers.test.mjs) · [Solver regression tests](../crates/pcalc-api/tests/graph_wave_1.rs) · [Native and web comparisons](../scripts/check-wasm.mjs)

[Line template tests](../scripts/graph-lines-qa.mjs) · [Row and list tests](../scripts/graph-rows-qa.mjs) · [Review index](pbs/V3_REVIEW_INDEX.md)
