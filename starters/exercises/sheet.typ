// The look of the sheet. Change it once, and every sheet you make from it follows.

#let problems = counter("problem")
#let parts = counter("part")

#let sheet(course: "", number: 1, author: "", id: "", body) = {
  set document(title: [#course, sheet #number], author: author)
  set page(
    paper: "a4",
    margin: (x: 2.4cm, top: 2.8cm, bottom: 2.4cm),
    header: [#course #h(1fr) #author, #id],
    footer: context align(center, counter(page).display("1 / 1", both: true)),
  )
  set text(size: 11pt, lang: "en")
  show title: set text(size: 19pt)
  title()
  v(0.6em)
  body
}

#let problem(name, task) = {
  problems.step()
  parts.update(0)
  block(
    width: 100%,
    above: 2em,
    below: 1.2em,
    inset: (left: 12pt, y: 4pt),
    stroke: (left: 2.5pt + rgb("#00718f")),
  )[
    *Problem #context problems.display(): #name* \
    #task
  ]
}

#let part = {
  parts.step()
  context parts.display("(a)")
  h(0.5em)
}
