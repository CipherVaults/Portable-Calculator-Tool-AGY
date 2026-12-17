# Portable Calculator Tool 3.0.0

**Development preview** · Changes since 2.3.0

For the published baseline, use the [full 3.0 Beta 1 release notes](RELEASE_NOTES_v3.0.0-beta.1.md). The working notes below record earlier development.

Scientific opens in **Calculate**. Press **HOME** to see the 17 apps and the new **Settings** tile (I). Choose **Opening screen** to start on HOME or return to your last app and tab instead. The same choice applies when you turn the calculator back on. Switching tools keeps your current work in place.

## Three things to try

1. **Make a triangle move.** Open Geometry from Scientific HOME. Draw a triangle, lock the length of one side and drag a free vertex. Watch the angles change while the locked side holds its length. You can send measurements to a list or spreadsheet.
2. **Find a missing value.** In Equation, choose **Solve for a variable**. Enter `A = B × C` for the area of a rectangle. Choose `C` as the unknown. In Variables, enter `A=18; B=6`. An area of 18 and a width of 6 give a height of 3. The solver reports how it found the answer and how closely it satisfies the equation.
3. **Read a graph.** Enter `x² − 4` in Graph & Table. Choose a range that includes −2 and 2. Use Trace to find both points where the curve crosses the horizontal axis, then check the values in Table.

## Make the calculator yours

| If you want to… | Where to look |
| --- | --- |
| Start the next calculation with the last answer | In Settings, choose **Use the answer** under **After a Scientific calculation**. An operator continues the calculation. A new digit starts a fresh one. |
| Change the formula you just evaluated | Choose **Edit the formula** in the same setting. |
| Draw without confirming the axes each time | Open Graph & Table, press the instrument’s Settings key and turn off **Check range before drawing**. You can still open **View window** to change the limits. |
| Keep Retro keys with a dark workspace | Open **Settings → Scientific → AGY-100 Pro finish** and select **Retro Grey**. Changing the app theme keeps the same calculator in the main window and Mini. |
| Look up a feature offline | Open **Manual** and press `/` to search the 44 chapters. Open a picture to enlarge it. **About PCT** goes directly to the last chapter. |

Obsidian brings back the gold keys and blue details of v2.3. Fine-grained charcoal surrounds the keys. A gold line marks your place in the manual, with warm 18 px text on smooth pages at default scale. The reading area stays clear of texture, including in the standalone manual.

The P on the title bar, in Mini and in About follows your app theme. Obsidian uses a gold P, Daylight uses a deep blue P on ivory and Retro has a stepped navy P. The Windows executable uses gold. The calculator uses the same three finishes as the 3D material study. The shell, keys and glass use pre-rendered materials. The LCD, lettering and controls stay live. New calculators and those previously set to follow the app start in Obsidian. Existing fixed finishes stay in place.

Press **SHIFT** then **AC** to switch off the AGY-100 Pro display. Its PCT logo matches the calculator finish, even when the rest of the app uses another theme. Press **ON** at any time to open your chosen screen. While the display is off, the keys still move and sound. Only **ON** runs a command.

New profiles start with quiet key sounds. **Settings → Scientific & Calculator → Key sounds** lets you mute them, hear a test press or adjust the sound when you let go. The defaults are Automatic, Marble, 24% volume and 50% key return. Saved choices, including mute, still apply.

## Inside the new manual

Open **Manual → Finding your way around** to find the HOME map and the function reference. Examples show what to enter, what to expect and which settings affect the result. The other workspaces, shortcuts, storage, backups and error messages have their own sections. On a wide screen the sides show the index and the sections of the current chapter. On a phone the contents panel closes when you choose a topic.

The manual now shows how to find the source of a spreadsheet error, read an uneven bill split and enter a power with a fractional exponent. Two new views show the same wave over 512 cycles and over just one. Two more views show which angle belongs to each sine and how to find the 25th square in a list. A small percentage change shows why the full answer differs from the headline. Two Statistics examples show how to read a two-sided test and a 95% interval. A third shows which group means the lines on a two-way ANOVA graph connect. Each language has 73 screen captures plus the keypad. On screen, typed expressions stay together where space permits. Printed tables keep the column headings with the first row. The closing credits and their links stay together when printed, including in Russian on US Letter.

**Technical reference** explains numerical precision, known limitations, data editions and the checks behind a result. The [reviewer guide](REVIEWER_GUIDE.md) gives the commands and primary references for independent review.

## More ways to work

- In **Calculate**, set the angle to degrees and enter `sin({30,45,60})`. The three answers start with 0.5, 0.7071 and 0.8660. Apply 26 functions to real lists, raise entries to a power or combine lists of equal length. A bad entry is identified by position and leaves the previous answers and the destination intact.
- A fractional position such as `2.000000000000000001` could overwrite entry 2. Calculate now refuses the assignment and keeps the previous value. Factoring, random counts, integer bounds, sample modes and seeds also check for whole numbers before conversion.
- Press **FORMAT** on a list to copy one value or the entire result. The companion numbers the rows and shows eight at a time. Even the last page of a 999-entry list copies in full with **Copy result**. Page changes leave a random sample alone.
- `List Ans` and `Ans` keep separate answers. By default, an operator after a list continues from that list. **Edit the formula** keeps your original expression. Find `List Ans` under **VARIABLE → U … → List 1–26**. Shortcut 0 selects it when available. List controls no longer offer formatting or factors for an unrelated earlier number.
- History now shows the ends and count of a long list. **Copy** and **Restore original** keep all its digits. **Show working** uses the actual list even for older entries that showed the preceding number. Worksheets avoid saving duplicate copies of each list. The recovery button stays under the pointer if moving focus starts another save.

- In **Calculus**, an ordinary integral needs a value at both ends. For `1/sqrt(x)` from 0 to 1, choose **Open Improper integral** when prompted, then press **EXE**. The answer is 2. The calculator carries over the formula, limits and tolerance. If you entered breakpoints, it keeps them with the original method.
- Recheck older areas involving a division by a number that can reach zero. A small multiplier could hide an unbounded term and produce a plausible answer. Calculus and Graph now check for that risk even at very small scales. Improper integration also handles more formulas with a vertical rise near either end, including `1/sqrt(1−x)` from 0 to 1. The manual explains how to distinguish that case from `1/x`, whose integral diverges there.
- **Keep very small answers.** Calculate and Distribution retain the exponent of a tiny normal density or binomial probability. You can take the logarithm of a normal cumulative probability at −40 standard deviations. If the calculator can only give a bound, Calculate stops and preserves the last answer.
- **Measure a small difference from a large mean.** Normal probability and density calculations now subtract entered decimals before rounding them for the statistical calculation. A fractional trial count can no longer become a whole number through rounding.
- **Repeat a set of random draws.** In Calculate, enter `Ran#0`, then `Ran#1` and `RanList#(2,1)`. The list continues where the first draw stopped. Reset and run `RanList#(3,1)` to get all three values together. PCT uses its own sequences. A number in parentheses, as in `Ran#(1)`, still sets a seed.
- Long list entries wrap near the middle on narrow screens. Row numbers keep their column, and Copy takes the complete list even when you are looking at the last page. Arabic guides keep the command and its digits in reading order.
- **Normal draws** take the standard deviation first. For three values with a mean of 50 and a standard deviation of 2, enter `RanNorm#(2,50,3)`. The entry guide shows the order in Calculate and Statistics. A short note explains the sampling limit. Copy stays beside the result on small screens.
- Saved formulas from earlier previews reopen as `NormAvg#(50,2,3)` to preserve their meaning. History can find these entries under either name. If you paste an old formula, replace `RanNorm#` with `NormAvg#` and keep the arguments in place.
- **Statistics** keeps separate groups distinct even when their codes differ only in the last decimal place. In two-way ANOVA, match the lines by their marker shapes or select a name to follow one series. The table keeps the full group codes.
- A fractional value can no longer round into a whole count in Statistics. The message identifies the list item or table cell to check. Editing the entry clears the previous warning. Expected counts in chi-square tests can still be fractional.
- **Statistics** keeps small differences between measurements, even if their first 16 digits agree. Tests of means keep the digits in the comparison value too. The result shows the difference before dividing by the standard error. If the two ends of a confidence interval would round to the same value, the calculator explains the limit.
- The shaded areas on a t curve now agree much more closely with the reported probability. Even with just two observations, the graph keeps a clear center and shows when the scale compresses long tails.
- **History** keeps the complete statistical explanation. **Restore original** shows the answer you saved. **Recalculate now** uses the current values if you chose a list. Copy keeps the precision note and avoids repeating a translated warning in English.
- Very small normal and Student’s t probabilities keep their exponent in Distribution and Statistics. In Distribution, you can reuse a result such as `5.60646 × 10⁻⁵²³` in Calculate. If the display shows `< 1 × 10⁻⁹⁹⁹⁹`, the probability is positive but too small to save. Distribution clears `p` so you cannot accidentally reuse an older answer.
- When History covers the calculator, restoring a calculation closes the panel so you can keep typing. On a wide screen, History can stay open beside your work.
- Enter **6 ÷** and use the fraction key to put **2** over **3**. The result is **9**. Typing `6/2/3` divides twice and gives **1**. **SHIFT** and the fraction key give you a whole number and two fraction boxes. If you saved a formula with the old fraction keys, check its parentheses before using it again.
- Long answers wrap inside the display. Small arrows show when more of the formula lies to either side. Move through the formula to check it without shifting the result.
- In Calculate, press **SHIFT** then **×10ˣ** to copy the formula and its answer or error. **SHIFT** then the decimal point pastes the formula. If your device blocks copying, find the saved text at the end of **CATALOG**.
- In Calculate, expand a graph result to see the saved formula, inputs and angle. **Copy result** gives you the value. **Copy steps** adds the working. In History, **Restore original** keeps the old answer. Choose **Recalculate with current graph** to use your edited curves instead.
- Financial shows the other valid rates when cash flows have several internal rates of return. It distinguishes a repeated answer, no solution and a calculation it could not verify. Expand the cash flows to see what was used. Restore keeps the original payments even if a worksheet list has changed.
- A vector result appears in **Vct Ans** and as a row in **Mat Ans**. A matrix with one row or one column updates both memories. A larger matrix changes only **Mat Ans**. A single number leaves both memories as they were.
- Store named matrices and vectors, work with complex matrix entries and solve polynomials up to degree six. Spreadsheet supports 2,048 cells. Recurrence can produce 999 rows.
- **Percentage Change** keeps the signed rate in Copy and History. Going from 1,000,000 to 1,000,001 adds one unit. **More digits** shows +0.0001% even though the headline says less than 0.01%. For any saved Percentage tool, open **≡** in History to copy the recorded steps.
- A change from −100 to −80 adds 20 units and gives −20%. A note explains why the signs differ. The gauge fills in partial steps and stops at 100%. Quick percentages use the original value, starting at 100 if blank. The label now says which value they use.
- For developers, [percentage change](SCIENTIFIC_METHODS_AND_LIMITS.md#percentage-change-and-the-original-digits) can now recover distinct integer inputs that a browser number would collapse. Send decimal strings to preserve both values across clients.
- **Tip & Bill Split** now shows who pays what when a bill does not divide evenly. For a total of 10.00 shared by three people, one pays 3.34 and two pay 3.33. Copy Result includes both amounts. Sending the calculation to Standard or Scientific keeps the more precise average.
- **Spreadsheet** explains a cell error in your language. If B1 depends on a broken A1, choose **Go to A1** in the formula editor, correct A1, press **EXE** and choose **Back to B1**. The row and column headings stay visible as you move through a large sheet. History starts with the selected cell and its result.
- Switch languages while editing a formula. The field labels, error explanation and repair buttons switch with you. Your draft and text selection stay in place.
- Spreadsheet and Recursion now group an implied product the same way as Calculate. `6/2(1+2)` gives **1**, while `6/2*(1+2)` gives **9**. In Spreadsheet, `=2A1` doubles cell A1. Use `=2*E2` to double E2, since `2E2` means 200. Filling a formula moves the cell reference and keeps the exponent.
- Graph & Table can now measure the signed or absolute area of a rapidly repeating sine or cosine, including the area against a horizontal line. A dense wave can appear as a band marked by its lowest and highest values. **One cycle** lets you see its shape without changing the integration limits. **Previous window** takes you back. [Examples and limits](REVIEWER_GUIDE.md#inspecting-a-dense-periodic-graph)
- The graph, exported images and manual use the same range display. Graph labels show π for the constant entered as `pi`. Saved graph results explain the calculation method and its limits in the current language.
- Graph & Table keeps small values when an equal amount is added and subtracted. For example, `(1e20+x)-1e20` now draws a diagonal line through zero. At `x = 0.5`, Trace and Table both show `0.5`. The [reviewer guide](REVIEWER_GUIDE.md#checking-large-offsets-in-graphs) gives the limits of this correction.
- The graph of `x^(1/3)` continues through negative inputs. Trace at −8 gives −2. At zero the curve has a vertical tangent. For `x^(2/3)` the two sides meet in a cusp. Write the fraction explicitly. A rounded decimal such as `0.3333333333333333` represents a different power.
- Use weighted regression, binomial confidence intervals and one-way Welch ANOVA. The calculator distinguishes exact expressions, decimal arithmetic and numerical estimates. [Methods and limits](SCIENTIFIC_METHODS_AND_LIMITS.md) explains where rounding and search bounds matter.
- A vertical hyperbola now shows the correct formula. Axis-aligned conics preserve zero coordinates and small offsets. Regression plots also work in the single-file calculator.
- In Dynamic Graph, pick a single row without changing Graph & Table. Tap the frame counter or press **OK** to play or pause. Decimal steps now reach endpoints such as 6.6 from 6.4 by 0.2. Conflicting letters and steps too small to distinguish stay in the editor for correction.
- Dynamic Graph keeps the limits written in a formula, shades inequalities and plots vertical lines. A letter used for a list must be different from the moving and fixed coefficients. Chapter 23 shows what each example should look like.
- Graph labels keep their natural width. The plot looks for space around curves and markers. The visible label and the accessible description now distinguish `(x^2)^3`, `x^23` and `x^2^3`. At x = 2 they give 64, 8,388,608 and 256.
- In a number such as `1e−3`, you can paste a mathematical minus or type a hyphen. Both mean 0.001 in Calculate, Graph and spreadsheet formulas. To subtract 3 from Euler’s number, enter `e − 3`. Earlier builds could mistake a pasted negative exponent for subtraction. Recalculate affected entries to check earlier results.
- Switch languages while editing. Graph ranges keep their numerical meaning when the decimal separator changes. Japanese, Chinese and Korean keyboard composition can finish before the calculator handles a command.

## When opening takes longer

On a slow start, a progress bar shows which part of the calculator or manual is opening. If the wait continues, choose **Try again** when it appears, or leave the window open to let it finish. If the browser shows **Reload PCT**, use that link when your connection returns. If only the PCT mark stays on screen, reload the page in your browser.

## Windows and offline use

Windows can keep one Mini ready for the next press of the Calculator key. The first time you close the last window, you can choose whether to stay in the tray. Change this later in **Settings → Advanced**. To stop the app entirely, choose **Quit completely**. Quit before disconnecting a drive that holds the portable app.

The installable web app checks every file before offering an update. If a file is missing or belongs to another build, the current offline copy stays in use. Close other calculator tabs before accepting an update. The standalone HTML file contains its own calculator and manual.

## If something goes wrong

Open **Settings → Diagnostics** to see startup time, recent calculator response times and technical errors. After an unexpected desktop exit, PCT may also show that the previous session ended early. Review a local report before choosing to save or copy it. Nothing is sent automatically. You can clear the record or switch recording off in the same place. The [diagnostics guide](DIAGNOSTICS.md) explains each field and its limits.

## Precision at the limits

Recheck older sine, cosine and tangent results for very small negative angles and angles close to a quadrant boundary in degrees or gradians. For example, `sin(−1e−50)` in degrees is about −1.74533 × 10⁻⁵². Earlier versions could return zero or reject an angle near a tangent pole. At exactly 90° the tangent remains undefined.

For a real cube root, `{-8,-27}^(1/3)` gives `{-2, -3}`. The calculator keeps the fraction you entered. A rounded decimal near one third is a different exponent. To calculate successive differences, give `ΔList` at least two entries.

When measurements are almost equal, rounding the input can hide the very differences you want to study. Keep the original digits. For extremely small normal probabilities, use the decimal result shown by PCT. Older programs reading only a numeric field can lose significant digits. The [reviewer guide](REVIEWER_GUIDE.md#checking-the-input-and-result-formats) identifies the affected tests and the fields to compare.

## Before trying the preview

Keep a backup of your existing work. Full project backups include the memory bank, Scientific session, list files and Geometry figures. If the Scientific session exceeds 1 MiB, export before closing. An oversized session may be too large to import. After exporting, clearing a confirmed long answer with **AC** can bring the session below the limit. If the warning clears, make another backup. Import recovery on Linux and Windows shutdown under load still need independent verification. Keep your original data until you have checked the restored copy.

The [project credits](../README.md#credits) are also in About and the offline manual. [Engineering status](pbs/CURRENT_STATE.md) tracks the remaining checks before release.
