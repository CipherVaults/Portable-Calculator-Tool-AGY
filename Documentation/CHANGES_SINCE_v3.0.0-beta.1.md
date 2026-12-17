# Changes since 3.0 Beta 1

These changes are on the development branch. For the published build and its known limits, see [3.0 Beta 1](RELEASE_NOTES_v3.0.0-beta.1.md).

## Graph & Table

- Insert several straight lines before drawing. The `ax + by + c = 0` template fills the first available row and opens another one as needed, up to 20. It leaves pending Graph and Dyna conflicts for you to resolve.
- Press **EXE** in a coefficient box to insert a line. Press **EXE** in a function row to continue to the graph. The equation stays editable. For example, `2x − 2 = 0` appears as `x = 1` and `−2y + 1 = 0` as `y = 1/2`.
- The calculator points to the coefficient that needs attention. It explains when all points satisfy the equation, when none do, and when a nonzero coefficient would round to zero. In the last case it stops before changing the equation.
- Invalid graph limits and parameter steps now reopen the relevant row and select the field to correct. The manual includes the line template, axis examples and both cases where the equation gives no single line in all 12 languages.

[Line template tests](../scripts/graph-lines-qa.mjs) · [Review index](pbs/V3_REVIEW_INDEX.md)
