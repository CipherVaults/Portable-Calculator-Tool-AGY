# Changes since 3.0 Beta 1

These changes are on the development branch. For the published build and its known limits, see [3.0 Beta 1](RELEASE_NOTES_v3.0.0-beta.1.md).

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

[Line template tests](../scripts/graph-lines-qa.mjs) · [Row and list tests](../scripts/graph-rows-qa.mjs) · [Review index](pbs/V3_REVIEW_INDEX.md)
