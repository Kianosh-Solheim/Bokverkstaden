// Ikonet til Bokverkstaden. Lag PNG: typst compile --font-path assets/fonts assets/src/icon.typ assets/icon.png --ppi 72
#set page(width: 1024pt, height: 1024pt, margin: 0pt, fill: none)
#set text(font: "EB Garamond")
#place(dx: 100pt, dy: 100pt, rect(width: 824pt, height: 824pt, radius: 185pt, fill: rgb("#1E4D3F")))
// ryggen
#place(dx: 100pt, dy: 100pt, box(width: 824pt, height: 824pt, clip: true, radius: 185pt, place(dx: 0pt, dy: 0pt, rect(width: 70pt, height: 824pt, fill: rgb("#163C31")))))
#place(dx: 220pt, dy: 200pt, rect(width: 620pt, height: 624pt, stroke: 4pt + rgb("#D9B45A")))
#place(dx: 220pt, dy: 200pt, box(width: 620pt, height: 624pt, align(center + horizon)[
  #text(size: 430pt, fill: rgb("#E3C57A"), weight: 500)[B]
]))
