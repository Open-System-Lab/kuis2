import React from "react";
import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { AnsweredCard } from "../components/answered-card.tsx";
import type { QuestionAnswerData } from "../src/core/question-core.ts";

// The 24 h room sweep redacts a question toolResult to `{roomId, expired:true}`
// (no answers/questionText/kind). /chat/<id> SSR crashed on `.answers.map`.
test("expired question stub renders a muted card instead of crashing", () => {
	const html = renderToStaticMarkup(
		<AnsweredCard answer={{ roomId: "ABC123", expired: true } as unknown as QuestionAnswerData} />,
	);
	assert.match(html, /data-testid="expired-question"/);
	assert.match(html, /Question expired/);
	assert.doesNotMatch(html, /data-testid="answered-card"/);
});
