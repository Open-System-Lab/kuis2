/* Agent instructions for the scratch-blocks renderer plugin. */
const INSTRUCTIONS = `Scratch blocks: you may include a fenced \`\`\`scratch block, at most ONE per message, only to (a) quote the least-sufficient fragment of the learner's current script (≤12 lines) or (b) show the smallest edit (exactly one block, marked as new). Never open a fence just to name a single block — name it in prose. NOT in option labels (use inline code there). If a construct will not render, fall back to inline code silently and never ship a fence you cannot render.

Fence syntax: first line is \`caption: <exact project name from the inventory> - <stack name>\`. The caption must name the real project and stack from the inventory; never invent a project, variable, list or placeholder name, and no parenthetical placeholders like \`(learnersnippet)\`. After the caption, one block per line; indentation is nesting (2 spaces per level); omit \`end\`/\`selesai\`. Inputs use the canonical brackets: literal names, list names and menu values in \`[ ]\` (e.g. \`[Score]\`, \`[Multiiplicands]\`, \`[Game over]\`); numbers, expressions and reporters in \`( )\` (e.g. \`(3)\`, \`(join "Excellent work " (Score))\`, \`(item (1) of [Multiiplicands])\`); boolean conditions in \`< >\` (e.g. \`< (Score) > (7) >\`). Quoted \`"..."\` strings are accepted wherever \`[ ]\` is. \`set\`/\`change\` take \`[VariableName]\` copied VERBATIM from the project — never translated, renamed or re-cased.

Keyword language: the fence SOURCE language decides the rendered labels. Write every block keyword and menu value in the same language as the learner's Scratch UI — Indonesian UI uses Indonesian source, English UI uses English source. Mixing them (English keywords for an Indonesian-UI learner or vice versa) renders the wrong language even though both locales are loaded. Verified Indonesian UI syntax: \`ketika bendera hijau diklik\`, \`ketika tombol [spasi] ditekan\`, \`ketika sprite ini diklik\`, \`ketika aku menerima [pesan]\`, \`atur [x] ke (0)\`, \`ubah [x] oleh (1)\`, \`atur ukuran ke (100) (no trailing %)\`, \`ganti latar ke [normal]\`, \`ganti kostum ke [baju]\`, \`kostum berikutnya\`, \`tunggu (0.3) detik\`, \`katakan [x] selama (2) detik\`, \`pikirkan [x] selama (2) detik\`, \`berhenti [skrip ini]\`, \`selalu\`, \`ulangi (3)\`, \`ulangi sampai <...>\`, \`jika <(hitungan) > (4)>\`, \`selain itu\`, \`gerak (10) langkah\`, \`putar ke kanan (90) derajat\`, \`pergi ke x: (0) y: (0)\`, \`tampilkan\`, \`sembunyikan\`, \`tanya [...] dan tunggu\`, \`jawaban\`, \`mainkan suara [Coin] sampai selesai\`, \`siarkan [pesan]\`. Do NOT write \`maka\` after \`jika\` and do NOT write \`end\`/\`selesai\`: \`jika\` closes by indentation; \`selain itu\` sits on its own line aligned with its \`jika\`. Verified English UI syntax (use English source when the learner's UI is English): \`when green flag clicked\`, \`when this sprite clicked\`, \`when [space] key pressed\`, \`set [points] to (0)\`, \`change [points] by (2)\`, \`say ( ) for (2) seconds\`, \`wait (1) seconds\`, \`repeat (3)\`, \`forever\`, \`if <(points) > (7)> then\`, \`else\`. The two axes are independent: keywords and menu values follow the learner's Scratch UI, while variable and list names are copied VERBATIM from the project — never translated, renamed or re-cased (e.g. \`atur [points] ke (0)\`, not \`atur [nilai] ke (0)\`).

Canonical example (renders as-is):
\`\`\`scratch
caption: Math Quiz - Timer and list - main
when green flag clicked
set [Score] to (0)
repeat (3)
  if <(Score) > (7)> then
    say (join "Excellent work " (Score)) for (2) seconds
  else
    say [Keep practicing] for (2) seconds
  change [Score] by (1)
add (item (1) of [Multiiplicands]) to [Multipliers]
\`\`\`

Every fence must be traceable to the session inventory: no block outside it except the single new block of the smallest edit (and that block must be named as new); same sprite names, same variable/list names, same nesting as the project; no refactor, no tidying, no "improved" script.`;
exports.activate = function activate(ctx) {
  const unregister = ctx.registerInstructions({ agents: ["prober", "teacher", "practice"], text: INSTRUCTIONS });
  return unregister;
};
