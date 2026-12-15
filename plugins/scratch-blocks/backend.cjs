/* Agent instructions for the scratch-blocks renderer plugin. */
const INSTRUCTIONS = `Scratch blocks: you may include a fenced \`\`\`scratch block, at most ONE per message, only to (a) quote the least-sufficient fragment of the learner's current script (≤12 lines) or (b) show the smallest edit (exactly one block, marked as new). Never open a fence just to name a single block — name it in prose. NOT in option labels (use inline code there). If a construct will not render, fall back to inline code silently and never ship a fence you cannot render.

Fence syntax: first line is \`caption: <exact project name from the inventory> - <stack name>\`. The caption must name the real project and stack from the inventory; never invent a project, variable, list or placeholder name, and no parenthetical placeholders like \`(learnersnippet)\`. After the caption, one block per line; indentation is nesting (2 spaces per level); omit \`end\`/\`selesai\`. Inputs use the canonical brackets: literal names, list names and menu values in \`[ ]\` (e.g. \`[Score]\`, \`[Multiiplicands]\`, \`[Game over]\`); numbers, expressions and reporters in \`( )\` (e.g. \`(3)\`, \`(join "Excellent work " (Score))\`, \`(item (1) of [Multiiplicands])\`); boolean conditions in \`< >\` (e.g. \`< (Score) > (7) >\`). Quoted \`"..."\` strings are accepted wherever \`[ ]\` is. \`set\`/\`change\` take \`[VariableName]\` copied VERBATIM from the project — never translated, renamed or re-cased.

Keyword language follows the learner's Scratch UI exactly. Indonesian UI: \`ketika bendera hijau diklik\`, \`atur [ ] ke ( )\`, \`ubah [ ] oleh ( )\`, \`tunggu ( ) detik\`, \`ulangi ( )\`, \`ulangi sampai <>\`, \`jika <> maka\` / \`selain itu\`, \`tanya ( ) dan tunggu\`, \`jawaban\`, \`katakan ( ) selama ( ) detik\`, \`masukkan ( ) ke [ ]\`, \`item ( ) dari [ ]\`, \`panjang dari [ ]\`. English UI (default only when the learner is taught in English): \`when green flag clicked\`, \`set [Score] to (0)\`, \`change [Score] by (2)\`, \`say ( ) for (2) seconds\`. The two axes are independent: his Indonesian UI still uses English project identifiers such as \`Score\`, \`timer\`, \`Number 1\`, \`Multiiplicands\`, \`Multipliers\`; \`atur [Skor] ke (0)\` is wrong when the project variable is \`Score\`.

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
