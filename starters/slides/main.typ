#set document(title: [Why bridges hum], author: "Your name")
#set page(paper: "presentation-16-9", margin: (x: 2.2cm, y: 1.8cm), fill: rgb("#f5f9fa"))
#set text(size: 22pt, fill: rgb("#10262e"), lang: "en")
#set list(marker: text(fill: rgb("#00718f"))[•], spacing: 0.9em)
#show title: set text(size: 52pt)

// Every heading starts a slide.
#show heading: it => {
  pagebreak(weak: true)
  block(below: 1.1em, text(size: 32pt, it.body))
}
#let note(body) = text(size: 16pt, fill: rgb("#4c646c"), body)

#align(horizon)[
  #title()
  #note[Your name, Structural Dynamics, 14 March 2027]
]

#set page(footer: context align(right, note(counter(page).display())))

= Wind makes the deck swing

- Air separates at the edges of the deck
- Vortices leave on alternating sides
- Each one pushes a little

= When the rhythm matches

#grid(
  columns: (1fr, 1fr),
  gutter: 1.5cm,
  align: horizon,
  $ f = "St" v / d $,
  [
    Vortices leave with frequency $f$. If it meets the natural frequency of the deck, the swing grows.
  ],
)

= What helps

+ Fairings that guide the air
+ Dampers in the deck
+ A stiffer cross section
