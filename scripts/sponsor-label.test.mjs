import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { main, sponsorLogins, sponsorsFromPayload } from "./sponsor-label.mjs";

function payload(logins, pageInfo = { hasNextPage: false, endCursor: null }) {
	return {
		data: {
			user: {
				sponsorshipsAsMaintainer: {
					nodes: logins.map((login) => ({ sponsorEntity: { login } })),
					pageInfo,
				},
			},
		},
	};
}

function jsonResponse(body, status = 200) {
	return {
		ok: status >= 200 && status < 300,
		status,
		async json() {
			return body;
		},
	};
}

test("reads sponsor logins from a GraphQL page", () => {
	assert.deepEqual(
		[...sponsorsFromPayload(payload(["Alice", "ExampleOrg"]))].sort(),
		["alice", "exampleorg"],
	);
});

test("pages through a maintainer's sponsors", async () => {
	const cursors = [];
	const fetchImpl = async (_url, init) => {
		const variables = JSON.parse(init.body).variables;
		cursors.push(variables.cursor);
		if (!variables.cursor) {
			return jsonResponse(payload(["First"], { hasNextPage: true, endCursor: "next" }));
		}
		return jsonResponse(payload(["Second"]));
	};
	const sponsors = await sponsorLogins("xgame92", {
		apiUrl: "https://api.github.com",
		token: "test",
		fetchImpl,
	});
	assert.deepEqual(cursors, [null, "next"]);
	assert.deepEqual([...sponsors].sort(), ["first", "second"]);
});

async function runMain(authorIsSponsor) {
	const dir = mkdtempSync(join(tmpdir(), "sponsor-label-"));
	const eventPath = join(dir, "event.json");
	writeFileSync(
		eventPath,
		JSON.stringify({ issue: { number: 12, user: { login: "Octocat" } } }),
	);
	const calls = [];
	const fetchImpl = async (url, init = {}) => {
		const text = String(url);
		calls.push(`${init.method ?? "GET"} ${text}`);
		if (text.endsWith("/graphql")) {
			return jsonResponse(authorIsSponsor ? payload(["octocat"]) : payload(["someoneelse"]));
		}
		if (text.endsWith("/labels/sponsor")) return jsonResponse({}, 404);
		return jsonResponse({});
	};
	const result = await main({
		env: {
			GITHUB_EVENT_PATH: eventPath,
			GITHUB_REPOSITORY: "gateweavehq/track",
			GITHUB_TOKEN: "test",
			SPONSOR_TARGETS: "gateweavehq,xgame92",
		},
		fetchImpl,
	});
	return { result, calls };
}

test("labels an issue opened by a sponsor", async () => {
	const { result, calls } = await runMain(true);
	assert.equal(result.labelled, true);
	assert(calls.some((call) => call.startsWith("POST https://api.github.com/repos/gateweavehq/track/labels")));
	assert(calls.some((call) => call.startsWith("POST https://api.github.com/repos/gateweavehq/track/issues/12/labels")));
});

test("does not label an issue opened by a non-sponsor", async () => {
	const { result, calls } = await runMain(false);
	assert.equal(result.labelled, false);
	assert(!calls.some((call) => call.includes("/labels")));
});
