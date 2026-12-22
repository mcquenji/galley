#import "sheet.typ": part, problem, sheet

#show: sheet.with(
  course: "Analysis 1",
  number: 3,
  author: "Your name",
  id: "12345678",
)

#problem[Limits][
  Show that $lim_(n -> infinity) (1 + 1/n)^n$ exists.
]

The sequence $a_n = (1 + 1/n)^n$ is increasing and bounded above by $3$. By the binomial theorem

$
  a_n = sum_(k=0)^n binom(n, k) 1/n^k
      <= sum_(k=0)^n 1/k!
      <= 1 + sum_(k=0)^infinity 1/2^k = 3 .
$

A bounded monotone sequence converges. $qed$

#problem[Derivatives][
  Differentiate the following functions.
]

#part $f(x) = x^2 e^x$

$ f'(x) = 2x e^x + x^2 e^x = x (x + 2) e^x $

#part $g(x) = ln(sin x)$

$ g'(x) = (cos x) / (sin x) = cot x $
