# Scientific keypad review · December 27, 2026

[Development changes](../CHANGES_SINCE_v3.0.0-beta.1.md) · [Methods and limits](../SCIENTIFIC_METHODS_AND_LIMITS.md) · [Review index](V3_REVIEW_INDEX.md)

The question for each entry is whether someone can finish a task with the displayed calculator keys. A working engine or a clickable desktop control alone cannot answer that question. The Calculate worksheet crosses several entries, including reuse, correction, deletion and selection of earlier lines.

The recorded sample used [15d6cb2](https://github.com/CipherVaults/Portable-Calculator-Tool-AGY/commit/15d6cb2435e9303bb9a9602e40e269546c27a6be), English, Chromium 159, a 1550 × 1100 desktop viewport and locally served test assets. No edits were present in the tested checkout. The two runs matched 87 of 95 and 57 of 72 expected text sequences. A match can mean a menu appeared or a clear warning was given. A mismatch can come from outdated labels, focus, an incomplete sequence or an actual bug. Earlier runs used different steps. These are observations, not a fix count or a certification.

| Review | Matching sequences | Groups in which all sampled sequences matched |
| --- | ---: | ---: |
| Original audit | 69 / 73 | 49 / 52 |
| Additional Database finding | 0 / 3 | 0 / 1 |
| Deeper Calculate review | 27 / 34 | 10 / 15 |
| Comparison cases | 48 / 57 | Separate controls |

Rows 6, 13, 22, 53, 56, 60, 63, 64 and 68 need follow-up. Reproduce the input and cursor position first. Some examples include observations from a separate targeted test or an unmerged proposal. Where the difference matters, the note identifies it. The source for the original comparison was the version 2.20 software guide and direct interactions with the PCT keypad. Several expectations reflect our own product decisions.


## Original audit

| ID | Operation | Matches | What to verify |
| ---: | --- | ---: | --- |
| 1 | Enter a statistics list without moving after every value | 2/2 | Entering 11, 21, 32, 43 and 59 in succession fills five rows of List 1. The map covers both the initial focus and manual navigation to the first row. |
| 2 | Enter equation coefficients | 1/1 | Key in 1, 2 and −2 for the three coefficients of x² + 2x − 2. Check where EXE advances and when the solution appears. |
| 3 | Enter spreadsheet cells in sequence | 1/1 | Typing 10 and then 20 should put them in consecutive rows. Protecting an uncommitted cell during a file operation has separate tests. |
| 4 | Start a negative number after an answer | 1/1 | The sign key starts a new negative value. Ordinary subtraction continues from the previous answer. The example ends at −50. |
| 5 | Use the list just entered for statistics | 1/1 | The five values in List 1 have a mean of 33.2. The calculation must use the edited source list. |
| 6 | Replace initial field values | **2/3** | The inequality and Base-N sequences matched. The matrix check expected a previous heading. The captured grid contains 1, 2, 3, 4 under the new dimensions label. Update the assertion and recheck the contents. |
| 7 | Edit a fraction inside an equation | 1/1 | The fraction key must keep the numerator and denominator together in one coefficient and leave the next coefficient alone. |
| 8 | Define two graph functions | 1/1 | Enter x² − 1 in the first row and x in the next. Initial focus and old demonstration text can change what the keys do. |
| 9 | Move between graph rows | 1/1 | The down key should take the editor from the first graph function to the second without rewriting the first one. |
| 10 | Draw a reciprocal from the fraction key | 1/1 | Enter 1/x as a stacked fraction in the graph editor. A screen match here says nothing about sampling near the pole at zero. |
| 11 | Enter parentheses in graph formulas | 1/1 | The sequence for 2 cos(x) + 1 should draw a curve without an extra closing bracket. |
| 12 | Close common and natural logs | 2/2 | The log 1000 and ln 90 paths check that the closing key and automatic brackets cooperate. |
| 13 | Get the sum and mean of a list | **0/2** | The Catalog can select a list. Spelling SUM or MEAN using letter keys still produces separate variables in these two sequences. Establish the intended shortcut and test both ways. |
| 14 | Use a stored X | 1/1 | The physical variable key should reuse a stored value of 6 so that adding 1 gives 7. |
| 15 | Enter and display complex numbers | 2/2 | Checks cover polar input in radians and the polar display for √(−1). A separate patch for values very close to the negative real axis still awaits integration. |
| 16 | Recover from a bad expression | 2/2 | The product goal is to return the cursor to the formula or to the graph function list. Duet corrected the original attribution. This BACK behavior was our usability judgment. |
| 17 | Calculate in another base | 1/1 | In hexadecimal, 1F + 1 gives 20, equivalent to 32 in decimal. Overflow limits need their own tests. |
| 18 | Insert a conversion from the Catalog | 1/1 | Using the conversion in Calculate, 25.4 cm should give 10 inches. |
| 19 | Edit a graph table input directly | 1/1 | The edited row begins with 5 and its function value becomes 120. The calculator keys can now change individual inputs. |
| 20 | Store and reuse polar registers | 1/1 | Store 7 in r and 8 in θ and obtain 15. The private changes also cover reuse after reopening and the larger set of variable slots. |
| 21 | Find matrix and vector commands inside Calculate | 1/1 | The map checks the available operations in the menu. The presence of a command alone cannot establish every dimension or result. |
| 22 | Find multiple numerical solutions | **0/1** | Spelling SOLVEN on the keypad entered six variables. The proposed SolveN command returns −1 and 6 for x² − 5x − 6 in Duet’s separate build. That code is still under review. |
| 23 | Find spreadsheet editing tools | 1/1 | The menu exposes operations such as copy, paste, fill and delete. Separate work guards edits during workbook changes and imports. |
| 24 | Assign a range of variables | 1/1 | One operation can store 10 in the registers A through F. The endpoints and persistence matter as much as the first value. |
| 25 | Return from a calculator setting | 1/1 | After choosing complex format, the parent Settings screen should show the new choice. |
| 26 | Wrap at the top of Settings | 1/1 | Pressing up on the first option should select the last one. |
| 27 | Enter financial dates with the keypad | 2/2 | The sequences cover replacing a sample date with and without clearing first. A fallback handles browsers where the date picker behaves like a text field. |
| 28 | Reuse a loan calculation | 2/2 | Carry the payment into the next calculation and the amortization view. Keep values that the user has edited. |
| 29 | Retire stale statistics | 1/1 | After changing List 1 an old interval must disappear, refresh or be clearly identified as stale. This screen test accepts any of those safe outcomes. |
| 30 | Protect existing probability lists | 1/1 | A simulation must not replace an occupied list silently. The check preserves 111, 222 and 333. |
| 31 | Run a simulation again | 1/1 | The next run should have fresh trial counts. Random values themselves may legitimately repeat. |
| 32 | Explain a bad confidence level | 1/1 | Typing 95 where the field expects a probability should identify the field and explain the zero-to-one range. |
| 33 | Keep a zero regression intercept | 1/1 | For three points exactly on y = 2x, the fitted slope is 2 and the intercept is 0. Large-offset data have additional numerical tests. |
| 34 | Place a tangent and read its point | 1/1 | The selected tangent shows its contact coordinates, including the example at (0, 1). |
| 35 | Keep matrix values across operations | 1/1 | Typed values should still be there when switching to a determinant. The separate issue of opening History over an unfinished edit has two unmerged proposals. |
| 36 | Use a stored variable in a graph | 1/1 | With A set to 5, the graph of Ax should behave like 5x. A separate family-trace change also keeps the correct parameter selected. |
| 37 | Update an angle after changing units | 1/1 | An angle of 90 degrees must not remain labeled as 90 radians. Extra review is pending for old answers in other apps, especially pinned and inactive views. |
| 38 | Allow expressions in numeric boxes | 7/7 | Seven routes cover fractions or division in Inequality, Equation, Matrix, Distribution, Financial, Recursion and Conic. |
| 39 | Enter graph window limits as expressions | 1/1 | Use 2π for the maximum x value. The graph must resolve it before changing windows. |
| 40 | Work with rectangular matrices | 1/1 | Transpose a three-by-two matrix. Separate tests exercise independent dimensions, hidden cells and movement between rows. |
| 41 | Show exact vector and matrix results | 2/2 | The length of (1, 3) is √10. The tested inverse uses rational entries. Exact forms are shown only when the engine can substantiate them. |
| 42 | Understand graph table separators | 2/2 | Semicolons are accessible from the Catalog. Commas must either give the intended table or explain ambiguous input. The test allows both outcomes. |
| 43 | Reuse exact answers | 3/3 | One third multiplied by three gives one directly and through a variable. The checks also exercise π and square roots. |
| 44 | Keep Ans available after clearing | 1/1 | After 7, EXE and AC, adding 1 should still give 8. Clearing the input and erasing the previous answer are different actions. |
| 45 | Correct a previous line and recalculate later lines | 2/2 | Duet reproduced the 5 → 15 → 16 chain on public dev with the right edit keys. The initial test had canceled the edit. The private build also improved what AC does during correction. |
| 46 | Insert a previous answer into a new expression | 1/1 | With 2 + already typed, inserting the earlier 56 should give 58 and preserve the current expression. |
| 47 | Choose a readable automatic display | 2/2 | Long fractions and decimals switch display appropriately. One captured example shows about 1.00000081. Display rounding and stored accuracy are separate. |
| 48 | Shift engineering notation | 1/1 | Forward and reverse engineering shifts change the exponent while retaining the numerical value. |
| 49 | Delete just one worksheet line | 1/1 | The sample covers access to the selected-line operations. Clearing the entire worksheet is tracked separately in row 63. |
| 50 | Choose a quartile method | 1/1 | Standard and OnData are available. The same choice feeds statistics and box plots. Exact matching to physical hardware at every boundary is still open. |
| 51 | Set number formats on the handheld | 1/1 | The format menu includes fraction presentation, square roots and π, and engineering symbols. |
| 52 | Compare a graph and table on the LCD | 1/1 | The map checks the handheld split-view option. Dedicated tests separately cover the graph, table and the switch between them. |

## Additional Database finding

| ID | Operation | Matches | What to verify |
| ---: | --- | ---: | --- |
| 53 | Use Database without touching the screen | **0/3** | OK or EXE can return to the table instead of inserting or storing. Down can stop early. All three routes need review, one with a navigation error. Duet supplied a separate repair. |

## Deeper Calculate review

| ID | Operation | Matches | What to verify |
| ---: | --- | ---: | --- |
| 54 | Bind powers to the correct factor | 8/8 | The eight samples include −2² = −4, πA² = 25π for A = 5 and nested negative powers. A separate control covers (−2)² = 4. |
| 55 | Distinguish ALPHA E from an exponent | 2/2 | With E set to 4, entering 2E + 3 as multiplication by the register gives 11. Scientific exponent input has a separate key path. |
| 56 | Round using the displayed precision | **0/1** | The FIX 3 script ended up testing 0 ÷ 3. Repair that sequence before judging the arithmetic. Duet separately reports 9.999 when 10 ÷ 3 is rounded to three places and multiplied by 3. |
| 57 | Navigate nested math slots | 5/5 | Tests cover powers inside roots, fractions, a derivative, returning to a numerator or denominator and deleting from an empty integral field. |
| 58 | Wrap an existing expression with a root | 1/1 | Insert a square root around an existing fraction without corrupting its slots. |
| 59 | Simplify a fraction one step at a time | 2/2 | 15/60 becomes 5/20 in the ordinary step or 3/12 with a divisor of 5. Both equal one quarter. |
| 60 | Insert combinations and permutations | **1/3** | The menu showed nCr and nPr, while the checker requested lowercase names. Rerun through to answers 120 and 720. The power-of-ten case matched. |
| 61 | Multiply adjacent variable names | 2/2 | With A = 5 and B = 6, AB is 30. With x = 2, Ax is 10. |
| 62 | Get integer quotient and remainder | 2/2 | The Catalog examples use 17 divided by 7, whose whole part is 2 and remainder is 3. |
| 63 | Clear the worksheet deliberately | **1/2** | The AC route matched. The other script expected Delete All where the screen offered Clear worksheet with a confirmation step. Check that path and cancellation. |
| 64 | Reach advanced functions from Calculate | **0/2** | The saved build could not reach a minimum or normal probability through these two Catalog routes. Local calculus and Duet distribution drafts still need to be combined and tested. |
| 65 | Insert a comparison from the Catalog | 1/1 | Check a less-than-or-equal comparison and its Boolean result. |
| 66 | Explain the colon key | 1/1 | The screen tells the user to press EXE between calculations or use division for a ratio. This test accepts useful guidance. It does not establish support for several expressions on one line. |
| 67 | Edit a previous formula with the cursor | 1/1 | Changing 12 + 5 to 12 + 7 produced 19. The earlier result of 17 must not remain on screen. |
| 68 | Factor the selected earlier result | **0/1** | The old shortcut took the latest 7. A targeted test with the correct selection showed 12 = 2² × 3 and kept Ans at 7. Reconcile the two routes. |

## Remaining comparison checks

- Recheck the expected heading for matrix multiplication. The observed entries were 14, 30, 20 and 44.
- Three graph checks tried to reach an obsolete first-row identifier. One sequence stopped early. Test named evaluation, one-line overwrite and power grouping from the current graph editor.
- Two angle checks ended in settings. Verify the current unit and return to Calculate before testing cosine and inverse sine.
- Replay complex squaring, sequence arguments and the exponent-template option. Compare the entered expression with the intended one before evaluating the answer.

## Limits of the evidence

The combined engine built twice with identical bytes. It matched the native engine on 25,712 fixed cases in each of three time zones, 5,120 instrument requests and 275,000 seeded requests, plus boundary checks. This demonstrates agreement on those inputs. Both builds can share the same error. Independent numerical references, native desktop testing, installed phones, physical calculator checks, language review and accessibility checks remain necessary.

The 12-language manual and the 229 Node tests passed the checkpoint checks following the test-comment correction. Hosted test results belong to the revision named on each run. Track proposal-specific results separately.
