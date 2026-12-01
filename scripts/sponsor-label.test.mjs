import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { main, sponsorLogins, sponsorsFromPayload } from "./sponsor-label.mjs";

function payload(logins, pageInfo = { hasNextPage: false, endCursor: null }, typename = "User") {
	return {
		data: {
			repositoryOwner: {
				__typename: typename,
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

test("pages through a maintainer's sponsors with the owner abstraction", async () => {
	const cursors = [];
	let query = "";
	const fetchImpl = async (_url, init) => {
		const body = JSON.parse(init.body);
		query = body.query;
		const variables = body.variables;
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
	assert.match(query, /repositoryOwner\(login: \$login\)/);
	assert.doesNotMatch(query, /user\(login: \$login\)/);
	assert.doesNotMatch(query, /organization\(login: \$login\)/);
});

test("reads sponsors for either owner type", () => {
	assert.deepEqual([...sponsorsFromPayload(payload(["UserSponsor"]))], ["usersponsor"]);
	assert.deepEqual(
		[...sponsorsFromPayload(payload(["OrgSponsor"], undefined, "Organization"))],
		["orgsponsor"],
	);
});

async function runMain(authorIsSponsor, { sponsorsToken = undefined } = {}) {
	const dir = mkdtempSync(join(tmpdir(), "sponsor-label-"));
	const eventPath = join(dir, "event.json");
	writeFileSync(
		eventPath,
		JSON.stringify({ issue: { number: 12, user: { login: "Octocat" } } }),
	);
	const calls = [];
	const authorizations = [];
	const fetchImpl = async (url, init = {}) => {
		const text = String(url);
		calls.push(`${init.method ?? "GET"} ${text}`);
		authorizations.push(init.headers?.authorization);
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
			...(sponsorsToken ? { SPONSORS_TOKEN: sponsorsToken } : {}),
			SPONSOR_TARGETS: "gateweavehq,xgame92",
		},
		fetchImpl,
	});
	return { result, calls, authorizations };
}

test("labels an issue opened by a sponsor", async () => {
	const { result, calls } = await runMain(true);
	assert.equal(result.labelled, true);
	assert(calls.some((call) => call.startsWith("POST https://api.github.com/repos/gateweavehq/track/labels")));
	assert(calls.some((call) => call.startsWith("POST https://api.github.com/repos/gateweavehq/track/issues/12/labels")));
});

test("uses an optional sponsor token only for sponsor reads", async () => {
	const { result, calls, authorizations } = await runMain(true, { sponsorsToken: "sponsor-readonly" });
	assert.equal(result.labelled, true);
	const graphqlIndexes = calls.flatMap((call, index) => (call.endsWith("/graphql") ? [index] : []));
	const restIndexes = calls.flatMap((call, index) => (call.endsWith("/graphql") ? [] : [index]));
	assert(graphqlIndexes.length > 0);
	assert(restIndexes.length > 0);
	for (const index of graphqlIndexes) assert.equal(authorizations[index], "Bearer sponsor-readonly");
	for (const index of restIndexes) assert.equal(authorizations[index], "Bearer test");
});

test("does not label an issue opened by a non-sponsor", async () => {
	const { result, calls } = await runMain(false);
	assert.equal(result.labelled, false);
	assert(!calls.some((call) => call.includes("/labels")));
});
