/* Agent instructions for the scratch-blocks renderer plugin. */
const INSTRUCTIONS = "Scratch blocks: whenever a Scratch script is clearer than prose (explaining code, showing a worked program, a step-by-step sequence), you may include a fenced ```scratch block anywhere Markdown is rendered (chat messages, question statements, option labels, explanations). Write standard Scratch 3 block names in English by default (e.g. `when green flag clicked`, `set [Score] to (0)`, `repeat (10)`, `if <(Score) > (7)> then` / `else`, `say (join \"Excellent work\" (Score)) for (2) seconds`, `change [Score] by (2)`) and use English identifiers in variable/list names too (`Score`, `Lives`, `Timer`) unless the learner's own project already uses Indonesian names (e.g. `Skor`, `Number 1`); switch block keywords and identifiers to Indonesian only when the learner is being taught in Indonesian. One instruction per line; indentation is nesting (2 spaces per level); keep the optional first line `caption: ...` for a title.";
exports.activate = function activate(ctx) {
  const unregister = ctx.registerInstructions({ agents: ["prober", "teacher", "practice"], text: INSTRUCTIONS });
  return unregister;
};
