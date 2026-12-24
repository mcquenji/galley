#import "style.typ": *
#show: style

= Heat in a rod

One end of a copper rod sits in ice, the
other in boiling water. The temperature
follows

$ (partial u)/(partial t)
  = alpha (partial^2 u)/(partial x^2) $

where $alpha$ says how fast copper evens
out a difference, as in @profile.

#figure(
  plot(at: (60, 300, 3000)),
  caption: [The profile straightens.],
) <profile>
