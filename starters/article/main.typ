#set document(title: [Heat flow in thin metal rods], author: "Your name")
#set page(paper: "a4", margin: (x: 2.6cm, y: 2.8cm), numbering: "1")
#set text(size: 11pt, lang: "en")
#set par(justify: true)
#set heading(numbering: "1.1")
#set math.equation(numbering: "(1)")
#show title: set text(size: 20pt)
#show heading: set block(above: 1.6em, below: 0.9em)

#align(center)[
  #title()
  #v(0.4em)
  Your name \
  Your university, #datetime.today().display("[day padding:none] [month repr:long] [year]")
]

#pad(x: 1.2cm, y: 1em)[
  #align(center)[*Abstract*]
  Say in a few sentences what you asked, what you did and what you found. #lorem(35)
]

= Introduction

#lorem(45) Fourier described this first @fourier1822.

= Method

The temperature $u(x, t)$ in the rod follows the heat equation

$ (partial u) / (partial t) = alpha (partial^2 u) / (partial x^2) $ <heat>

where $alpha$ is the thermal diffusivity. We solve @heat with the values from @materials.

#figure(
  table(
    columns: 3,
    align: (left, right, right),
    stroke: none,
    table.hline(),
    table.header[Material][$alpha$ in mm²/s][Length in cm],
    table.hline(stroke: 0.5pt),
    [Copper], [111], [30],
    [Aluminium], [97], [30],
    [Steel], [15], [25],
    table.hline(),
  ),
  caption: [The rods we used.],
) <materials>

= Results

#lorem(60)

#bibliography("references.bib")
