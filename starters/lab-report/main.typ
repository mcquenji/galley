#set document(title: [Resistance of a copper wire], author: "Your name")
#set page(
  paper: "a4",
  margin: (x: 2.5cm, y: 2.6cm),
  footer: context [Group 4 #h(1fr) #counter(page).display("1 / 1", both: true)],
)
#set text(size: 11pt, lang: "en")
#set par(justify: true)
#set heading(numbering: "1.")
#show title: set text(size: 20pt)
#show heading: set block(above: 1.6em, below: 0.9em)

#title()

#table(
  columns: (auto, 1fr, auto, 1fr),
  stroke: none,
  inset: (x: 0pt, y: 4pt),
  column-gutter: 12pt,
  [*Course*], [Laboratory 1], [*Date*], [14 March 2027],
  [*Group*], [4], [*Supervisor*], [Name],
  [*Authors*], [Your name, your partner], [], [],
)

= Goal

Find the specific resistance $rho$ of copper from the voltage and current along a wire of known length.

= Setup

The wire is #box[$ell = 2.00 "m"$] long and #box[$d = 0.20 "mm"$] thick. Voltage and current are measured at the same time.

= Measurements

// The table comes straight from the file, so new values only go in one place.
#let rows = csv("data/measurements.csv").slice(1)

#figure(
  table(
    columns: 4,
    align: right,
    stroke: none,
    inset: (x: 12pt, y: 5pt),
    table.hline(),
    table.header[No.][$U$ in mV][$I$ in mA][$R$ in Ω],
    table.hline(stroke: 0.5pt),
    ..rows
      .enumerate()
      .map(((i, (u, a))) => (
        str(i + 1), u, a,
        str(calc.round(float(u) / float(a), digits: 3)),
      ))
      .flatten(),
    table.hline(),
  ),
  caption: [Voltage and current along the wire.],
)

= Evaluation

#let mean = rows.map(((u, a)) => float(u) / float(a)).sum() / rows.len()

The mean resistance is #box[$R = #calc.round(mean, digits: 3) thin Omega$]. With the cross section $A = pi d^2 slash 4$ this gives

$ rho = R A / ell = #calc.round(mean * calc.pi * calc.pow(0.1, 2) / 2, digits: 4) thin (Omega "mm"^2) / "m" . $

= Discussion

Compare the result with the literature value and explain where the difference may come from.
