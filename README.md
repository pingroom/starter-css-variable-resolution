# CSS variable resolution with PingRoom

A retained design export contains several possible declaration environments. Ask its named theme owner which environment is active, then resolve the exported custom-property references in code. The result preserves token boundaries and explains missing variables, cycles and fallbacks. Unknown withholds the analysis.

This starter uses `@pingroom/sdk` **0.9.0** and Node **22+**. It writes local JSON only; it does not read a browser, change a stylesheet or deploy a theme.

## Offline demo

Choose **Use this template** and clone your copy:

```sh
npm ci
npm test
npm run demo
```

Installation needs npm access. Tests and the demo use the pinned SDK with a local mock transport and need no credentials or network. Four isolated sessions demonstrate a resolved day theme, a night theme recovered through a fallback, an incomplete export and Unknown. Live phone delivery has not been tested.

## Connect and run

```sh
cp examples/css.json css.json
cp config.example.json config.json
npm run connect
npm run inspect
```

Open the pairing URL, grant a **standard private room**, and complete pairing. Connection data is saved privately in `.pingroom/`. `inspect` lists room member UUIDs; verify the intended theme owner in the app and copy their exact UUID and a label into `config.json`.

Alternatively, copy `.env.example` to `.env` and set **both** `PINGROOM_TOKEN` and `PINGROOM_ROOM`. A partial or blank environment pair fails; it never borrows a value from saved credentials. Room codes are twelve uppercase letters or digits. The required capabilities are `pingroom:rooms:read` and `pingroom:questions:ask` (also used for Question reads). Pairing does not request a scopes subset; the server grants the registration capabilities. To target someone other than the account that connected the agent, that account must be a room owner/admin or the room must allow `everyone_can_trigger`. See [the official agent contract](https://pingroom.io/agent.md).

Adapt `css.json` to a retained export and review what will be sent:

```sh
npm run preview
npm start
# After the owner answers, read that same Question:
npm start
npm run status
npm run report
npm run export
```

One direct Question asks the configured owner to identify an environment or choose Unknown. It expires after fifteen minutes. Only the snapshot ID, title, context, environment labels/references, recipient UUID and hashes leave the machine; declarations, consumer labels and token bodies stay local. Keep metadata suitable for the room. `preview` prints the complete local source.

`report` saves `.css/report.json`; `export` saves `.css/resolution.json`. Both include source hashes, policy, the selected environment and attributed answer evidence. Known environments produce a **complete analysis** even when values are invalid or exceed a limit. Inspect `analysis.status` and individual diagnostics: only `resolved` supplies `resolutionBundle`; `invalid` or `limited` withholds that bundle. Unused invalid declarations remain visible and counted. Unknown, unanswered, cancelled, expired and invalidly attributed answers cannot export an analysis.

Exit codes: **0** completed analysis/local command, **1** invalid input or operation, **2** unresolved terminal answer or Unknown, **3** waiting, **4** uncertain creation. A completed analysis is not proof that the values satisfy a consuming CSS property's grammar.

## Input contract

Supply `snapshotId`, `title`, `context`, `environments` and `consumers`. Each environment has `id`, `label`, `reference` and `declarations`; each declaration has `name` and `value`. Each consumer has `id`, `label` and `value`. See [the complete example](examples/css.json).

Values are arrays of explicit nodes:

```json
[
  { "type": "token", "value": "1px" },
  { "type": "token", "value": " " },
  { "type": "var", "name": "--accent", "fallback": ["red"] }
]
```

A token string is the opaque spelling of **one token from your upstream tokenizer**. The adapter must expose every `var()` reference as a `var` node. This code does not parse or validate token spellings, discover references hidden in strings, or concatenate output into CSS. Output is a token array: `["20", "px"]` remains two tokens, never the dimension token `20px`.

For a `var` node, `fallback: null` means absent; `fallback: []` means a valid empty fallback. Fallbacks contain literal token strings only. An empty declaration `value: []` is valid and does not use a caller's fallback. Names are case-sensitive ASCII `--` followed by a letter/underscore and up to 29 letters/digits/underscores/hyphens. `--Accent` and `--accent` differ.

Bounds: 1–3 environments, 0–16 declarations per environment, 1–8 consumers, 0–16 nodes per value, 0–16 fallback tokens, 48 UTF-16 units per token and **64 expanded tokens per value**. Metadata has explicit bounds in `src/css.js` and the assembled Question must fit 500 UTF-16 units. Local input is limited to 64 KiB; strict JSON rejects duplicate keys, unsafe/non-integer numbers and malformed Unicode.

The graph is built before substitution. Every declaration in a directed cycle is invalid, even if its own reference has a fallback. A declaration outside that cycle can recover by referencing a cyclic value with a fallback. Missing references behave likewise. Diagnostics retain dependency paths and cycle witnesses; `dependencies` describes declaration edges. Limits are implementation refusals, not CSS invalidity: they propagate as `limited`, cannot trigger a fallback and never silently truncate.

## Scope and adaptation

This implements a token subset of [CSS Variables Level 1, 16 June 2022, sections 2.3 and 3](https://www.w3.org/TR/2022/CR-css-variables-1-20220616/). The [current editor draft](https://drafts.csswg.org/css-variables/) delegates substitution and cycle behavior to CSS Values; this starter does not claim full current browser equivalence.

Your exporter must select the cascade for a **single element and environment** before producing these declarations. Excluded: CSS parsing, cascade, inheritance, registered custom properties, CSS-wide keywords, animation taint, nested references in fallbacks, other substitution functions and consuming-property grammar. Do not represent a guaranteed-invalid upstream value as an empty array. Export supported declarations or reject the snapshot upstream.

Populate `css.json` with an export from your tokenizer, document each environment revision, configure the owner who can identify the deployed environment, then consume the token arrays and diagnostics locally. `src/css.js` exposes the pure `validateCssInput` and `resolveCss` functions. Rendering or applying the result requires a separate adapter; no external action runs automatically.

## Recovery and private state

Creation intent is persisted before a POST. A lost or malformed response leaves an uncertain attempt; running again never creates a replacement. Inspect it with:

```sh
npm run status
npm run find-id
npm run recover -- EXACT_LOWERCASE_QUESTION_UUID
```

`find-id` searches a bounded recent list. An empty result does not prove creation failed. Recovery fetches and verifies the exact saved prompt, options, recipient, room, correlation, hashes, asking registration and lifetime. Do not delete state to retry an uncertain send.

`.css/`, `.pingroom/`, `.env`, `css.json` and `config.json` are ignored. State and output files use atomic writes, private modes and an exclusive lock. Do not edit a session's source/configuration after sending. For a new snapshot, archive the entire checkout privately and start a fresh template checkout after resolving any uncertain attempt. Remove a stale `.css/.lock` only after checking that no starter process owns it. State validates consistency; local files are not tamper-proof signatures.

MIT licensed. GitHub Actions runs offline tests and the demo on Node 22 and 24.
