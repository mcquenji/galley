#set document(title: [Linear Algebra], author: "Your name")
#set page(paper: "a4", margin: (x: 2.6cm, y: 2.6cm), numbering: "1")
#set text(size: 11pt, lang: "en")
#set par(justify: true)
#set heading(numbering: "1.1")
#show title: set text(size: 22pt)
#show heading.where(level: 1): set block(above: 2em, below: 1em)

#let boxed(kind, color) = (name, body) => figure(
  kind: "statement",
  supplement: kind,
  numbering: "1",
  block(
    width: 100%,
    inset: (x: 12pt, y: 10pt),
    radius: 3pt,
    fill: color.lighten(88%),
    align(left)[*#kind #context counter(figure.where(kind: "statement")).display()* (#name). #body],
  ),
)
#let definition = boxed("Definition", rgb("#00718f"))
#let theorem = boxed("Theorem", rgb("#bd1559"))
#let proof(body) = [_Proof._ #body #h(1fr) $square$]

#title()
Winter term, Prof. Name

#outline(depth: 1)

= Vector spaces

#definition[Subspace][
  Let $V$ be a vector space over $KK$. A non-empty subset $U subset.eq V$ is a _subspace_ if for all $u, v in U$ and $lambda in KK$ we have $u + v in U$ and $lambda u in U$.
] <subspace>

#theorem[Intersection][
  If $U$ and $W$ are subspaces of $V$, so is $U inter W$.
]

#proof[
  Both contain $0$, so the intersection is not empty. Let $u, v in U inter W$. By @subspace the sum $u + v$ lies in $U$ and in $W$, and the same holds for $lambda u$.
]

= Linear maps

- A map $f: V -> W$ is linear if $f(lambda u + v) = lambda f(u) + f(v)$.
- Its kernel $ker f$ and image $op("im") f$ are subspaces.
- For finite dimensions: $dim V = dim ker f + dim op("im") f$.
