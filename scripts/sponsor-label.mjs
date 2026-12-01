#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const SPONSOR_QUERY = `query ($login: String!, $cursor: String) {
  repositoryOwner(login: $login) {
    __typename
    ... on User {
      sponsorshipsAsMaintainer(first: 100, after: $cursor) {
        nodes {
          sponsorEntity {
            __typename
            ... on User { login }
            ... on Organization { login }
          }
        }
        pageInfo { hasNextPage endCursor }
      }
    }
    ... on Organization {
      sponsorshipsAsMaintainer(first: 100, after: $cursor) {
        nodes {
          sponsorEntity {
            __typename
            ... on User { login }
            ... on Organization { login }
          }
        }
        pageInfo { hasNextPage endCursor }
      }
    }
  }
}`;

function connectionOf(payload) {
	return payload?.data?.repositoryOwner?.sponsorshipsAsMaintainer ?? null;
}

export function sponsorsFromPayload(payload) {
	const connection = connectionOf(payload);
	return new Set(
		(connection?.nodes ?? [])
			.map((node) => node?.sponsorEntity?.login?.toLowerCase())
			.filter(Boolean),
	);
}

async function graphql(fetchImpl, apiUrl, token, query, variables) {
	const response = await fetchImpl(new URL("/graphql", apiUrl), {
		method: "POST",
		headers: {
			accept: "application/vnd.github+json",
			authorization: `Bearer ${token}`,
			"content-type": "application/json",
			"x-github-api-version": "2022-11-28",
		},
		body: JSON.stringify({ query, variables }),
	});
	if (!response.ok) throw new Error(`GitHub GraphQL answered ${response.status}`);
	const payload = await response.json();
	if (payload.errors?.length) {
		throw new Error(`GitHub GraphQL refused the sponsors query: ${payload.errors[0]?.message ?? "unknown error"}`);
	}
	return payload;
}

export async function sponsorLogins(target, { apiUrl, token, fetchImpl = fetch }) {
	const sponsors = new Set();
	let cursor = null;
	for (;;) {
		const payload = await graphql(fetchImpl, apiUrl, token, SPONSOR_QUERY, { login: target, cursor });
		for (const login of sponsorsFromPayload(payload)) sponsors.add(login);
		const page = connectionOf(payload)?.pageInfo;
		if (!page?.hasNextPage) return sponsors;
		cursor = page.endCursor;
	}
}

async function rest(fetchImpl, apiUrl, token, path, init = {}) {
	const response = await fetchImpl(new URL(path, `${apiUrl}/`), {
		...init,
		headers: {
			accept: "application/vnd.github+json",
			authorization: `Bearer ${token}`,
			"content-type": "application/json",
			"x-github-api-version": "2022-11-28",
			...(init.headers ?? {}),
		},
	});
	return response;
}

async function ensureSponsorLabel(fetchImpl, apiUrl, token, repository) {
	const labelPath = `/repos/${repository}/labels/sponsor`;
	const existing = await rest(fetchImpl, apiUrl, token, labelPath);
	if (existing.ok) return;
	if (existing.status !== 404) throw new Error(`Reading the sponsor label answered ${existing.status}`);
	const created = await rest(fetchImpl, apiUrl, token, `/repos/${repository}/labels`, {
		method: "POST",
		body: JSON.stringify({
			name: "sponsor",
			color: "b89200",
			description: "Opened by a GitHub sponsor",
		}),
	});
	if (!created.ok && created.status !== 422) {
		throw new Error(`Creating the sponsor label answered ${created.status}`);
	}
}

async function addSponsorLabel(fetchImpl, apiUrl, token, repository, issueNumber) {
	const response = await rest(fetchImpl, apiUrl, token, `/repos/${repository}/issues/${issueNumber}/labels`, {
		method: "POST",
		body: JSON.stringify({ labels: ["sponsor"] }),
	});
	if (!response.ok) throw new Error(`Adding the sponsor label answered ${response.status}`);
}

export async function main({ env = process.env, fetchImpl = fetch } = {}) {
	const eventPath = env.GITHUB_EVENT_PATH;
	const repository = env.GITHUB_REPOSITORY;
	const token = env.GITHUB_TOKEN;
	const sponsorsToken = env.SPONSORS_TOKEN || token;
	if (!eventPath || !repository || !token) throw new Error("Missing GitHub Actions context");
	const event = JSON.parse(readFileSync(eventPath, "utf8"));
	const issue = event.issue;
	const author = issue?.user?.login?.toLowerCase();
	if (!issue || !author || issue.pull_request) return { labelled: false, reason: "not an issue" };

	const apiUrl = env.GITHUB_API_URL ?? "https://api.github.com";
	const targets = (env.SPONSOR_TARGETS ?? "gateweavehq,xgame92")
		.split(",")
		.map((target) => target.trim())
		.filter(Boolean);
	const sponsorSets = [];
	for (const target of targets) {
		sponsorSets.push(await sponsorLogins(target, { apiUrl, token: sponsorsToken, fetchImpl }));
	}
	if (!sponsorSets.some((set) => set.has(author))) return { labelled: false, author };

	await ensureSponsorLabel(fetchImpl, apiUrl, token, repository);
	await addSponsorLabel(fetchImpl, apiUrl, token, repository, issue.number);
	return { labelled: true, author };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	main().then(
		(result) => {
			if (result.labelled) console.log(`Labelled issue author ${result.author} as a sponsor.`);
			else console.log("No sponsor label needed.");
		},
		(error) => {
			console.error(error instanceof Error ? error.message : error);
			process.exitCode = 1;
		},
	);
}
