#import "@preview/lilaq:0.7.0" as lq

// Temperature of a copper rod, 1 m long, that starts out cold.
#let profile(t) = x => {
  let u = 100 * x
  for n in range(1, 60) {
    let k = n * calc.pi
    u += 200 / k * calc.pow(-1, n) * calc.sin(k * x) * calc.exp(-1.17e-4 * k * k * t)
  }
  u
}

#let plot(at: ()) = {
  let xs = lq.linspace(0, 1, num: 80)
  let colors = (rgb("#00718f"), rgb("#bd1559"), rgb("#b98900"))
  lq.diagram(
    width: 9.4cm,
    height: 4.6cm,
    xlabel: [$x$ in m],
    ylabel: [$u$ in °C],
    legend: (position: top + left),
    ..at
      .zip(colors)
      .map(((t, c)) => lq.plot(xs, xs.map(profile(t)), mark: none, stroke: 1.1pt + c, label: [#t s])),
  )
}

#let style(body) = {
  set page(width: 14cm, height: 16.4cm, margin: (x: 1.5cm, y: 1.5cm))
  set text(size: 11.5pt)
  set par(justify: true)
  show heading: set text(size: 1.45em)
  show heading: set block(below: 0.9em)
  body
}
