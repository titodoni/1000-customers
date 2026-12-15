# Critique — 1000 Customers Before You Ship (app screen redesign)

Direction: `true-black-flat`, seed 1307118025, dealt with `draw.mjs --app --kind analytics`.
Face: the product's own orange as the single data hue (the sheet's "one data hue from the product's
world" option) instead of the dealt lime; ground left at true #000.
Signature element: the swarm itself — the live feed of buyers landing, and the price histogram with
the sweet-spot marker.

## ROUND 1 (before)

```
Seen in one second: a dark page with a centred "VERDICT" block, then four stacked panels; the page is
1.9 screens tall and the segment panel leaves 350px of dead space under its last row.
Idea (one sentence): none beyond the category — a pitch box, a counter, four result cards.
Live thing: the counter and the streaming feed (the one thing that is this product).
Layout words by section: hero=centred verdict / results=two-up card grid / actions=three equal buttons
Scores: design 4.5 · usability 5.5 · creativity 4.0 · content 4.0 → overall 4.5
Caps applied: none.
Top three problems:
1. Jargon with no key: "buy intent", "median WTP", "price curve", "conversion" appear with no
   definition anywhere, and the report cannot be read without knowing the model's tag vocabulary.
2. Dead space and scroll: 1.9 screens, a 350px hole under the segment list, two panels stopping 120px
   apart, and the actions only reachable at the very bottom.
3. No evidence beside the numbers: a rate with no buyer count, objections with no share of the panel,
   no per-segment willingness to pay, no sample of what buyers actually said.
```

## ROUND 2 (after)

```
Seen in one second: "Demand read", one sentence verdict ("21% would buy, strongest with indie hackers,
blocked mainly by too expensive"), then five plain-language numbers, the segment table, and the five
reasons buyers said no — all above the fold at 1440x900.
Idea (one sentence): the panel's answer arrives as a market-research read — the verdict first, the
five numbers that back it, then the evidence that produced them, one screen per state.
Live thing: the run itself (1,000 buyers streaming in, with a running would-buy rate per segment) and
the four ways the report re-cuts the same panel (segment, country, stated budget, age).
Layout words by section: title=left, actions=right / KPIs=one divided strip / evidence=7+5 panels /
detail=7+5 panels.
Scores: design 7.5 · usability 8.5 · creativity 6.5 · content 8.5 → overall 7.8
Caps applied: none.
Top three problems found in this round, and the fix made:
1. Scope ambiguity in the price numbers: the median and the quartiles are computed over buyers who
   named a price above zero, but the copy read "half would pay more, half less" and "Half pay up to".
   Fixed: the subline now says "middle of the buyers who named a price", the cells are labelled
   "Payers: …", and the panel caption states the scope.
2. An objection share that could be read as a share of buyers: "194 buyers · 21%" next to "913
   objections · 1,000 buyers". Fixed: "194 buyers · 21% of no's".
3. A run stopped early reported 908 "failed calls" that were never made, because the aggregate counted
   the unanswered slots as failures. Fixed: only answered rows are aggregated and the failure count
   comes from the run itself; the meta line says "run stopped early".
Still short of the bar:
- The report is 1.5 screens at 1440x900 (was 1.9 with a third of the content). The second row (price
  histogram, buyer quotes) still sits below the fold; the answer itself does not.
- The price histogram is drawn by the shared chart helper; on a phone it becomes a bar list, which
  reads better than seven unlabelled columns.
- Demo mode repeats six stock reactions, so "In their words" is repetitive offline. Live runs do not.
```
