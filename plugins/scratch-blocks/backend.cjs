/* Agent instructions for the scratch-blocks renderer plugin. */
const INSTRUCTIONS = "Scratch blocks: whenever a Scratch script is clearer than prose (explaining code, showing a worked program, a step-by-step sequence), you may include a fenced ```scratch block anywhere Markdown is rendered (chat messages, question statements, option labels, explanations). One instruction per line; indentation is nesting (2 spaces per level); use `selain itu` (or `else`) for the second arm of `jika ... maka`, and keep the optional first line `caption: ...` for a title. Use the Indonesian Scratch 3 block names you are teaching (e.g. `ketika bendera hijau diklik`, `atur Score ke 0`, `ulangi 10`, `jika Score > 7 maka`, `katakan \"Excellent work\" selama 2 dtk`); only emit real Scratch 3 blocks.";

exports.activate = function activate(ctx) {
  const unregister = ctx.registerInstructions({ agents: ["prober", "teacher", "practice"], text: INSTRUCTIONS });
  return unregister;
};
