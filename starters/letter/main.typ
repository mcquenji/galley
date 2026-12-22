#set document(title: [Extension for the lab report], author: "Your name")
#set page(paper: "a4", margin: (left: 2.5cm, right: 2cm, top: 2cm, bottom: 2.5cm))
#set text(size: 11pt, lang: "en")

#align(right)[
  *Your name* \
  Street 1, 12345 City \
  you\@example.com
]

// Sits behind the window of a DL envelope.
#place(top + left, dy: 3.1cm, block(width: 8cm)[
  Institute of Applied Physics \
  Attn. Name \
  University Street 2 \
  12345 City
])

#v(6.2cm)
#align(right)[City, #datetime.today().display("[day padding:none] [month repr:long] [year]")]
#v(0.6em)

*#context document.title*

Dear Name,

#lorem(40)

#lorem(25)

Kind regards

#v(1.4cm)
Your name
