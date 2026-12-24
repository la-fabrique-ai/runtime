# Findings: the network — tools through a gateway, the bridge DNS, a VM through the proxy

Ticket T-157, brief `reseau-constat-passerelle-dns-vm.md` (brief 1 of the design
`reseau-et-proxy-design.md`, section 7). A findings document, no product code:
nothing in the product changes here (not the proxy, not the access rules, not
what is copied into an instance). The next network briefs are written on these
answers. The document is written in three steps (three sub-tasks of the
ticket); this version holds the questions 1 to 5 and 7. Questions 6 and 8 are marked
**to come**.

No credential is written anywhere in this document: a header is quoted by its
name, never by its value; every credential used or seen in a test was either a
dummy string or the executor's own, passed in memory and never printed.

Quick reading:

| Question | What is true today | Status |
|---|---|---|
| 1. Each tool and an API address | All three tools take an API address from a setting, accept a plain `http://` address on the loopback address (`127.0.0.1`; a LAN address was not tried), send a dummy credential without checking it, and keep working when every other host is refused. Claude Code accepts an address with a subscription (tried for real); for Codex the subscription path was only partly tried (a dummy login), for OpenCode not at all. Two things to know before writing the gateway: all three send gateway traffic through `HTTP_PROXY` unless `NO_PROXY` names the gateway, and Claude Code with a gateway credential variable does not send the subscription capability in `anthropic-beta` | Answered, with limits (section 1) |
| 2. What a provider answers | Documented for Anthropic and OpenAI: overload is 529 (Anthropic, documented as costing no quota) or 503 (OpenAI, quota effect not documented); a quota is a 429 whose reset time is a header (Anthropic) or absent (OpenAI quota); a refused credential is a 401. No real overload, quota or refusal was met, and none was caused | Answered from the documentation (section 2) |
| 3. The shortest request, outside the tool | Not tried, with a key (the executor has none) and with the subscription (the provider's documentation does not allow a program other than its own tool to carry it) | Not tried, reasons in section 3 |
| 4. A long answer through a relay | A relay between Claude Code and the provider, on a real session of at least one hour, passed every answer as it came, without a cut. Only Claude Code could be tried with a real credential | Answered for Claude Code (section 4) |
| 5. The bridge DNS | Incus has no typed setting that stops the bridge's name service: `dns.mode=none` did not stop the bridge from answering (lines 1 and 2 of the table: a query for `example.com` and for the name of another instance both got an answer). One raw line, `raw.dnsmasq=port=0`, stops it and keeps the DHCP (a container and a VM both got a lease, and the lease no longer names a DNS server). From a container and a VM, a DNS query to the bridge and to the outside got no answer, with an access rule that refuses the rest | Answered (section 5) |
| 6. A VM through the proxy | to come | — |
| 7. The address of an instance | With `security.mac_filtering` and `security.ipv4_filtering`, a container and a VM (root) could not take another instance's address, the proxy stand-in's address, an unassigned address or another instance's MAC: none of the frames reached the other side; ARP spoofing, which poisons a neighbour without the filters, did nothing. Listening (promiscuous for the VM) showed only broadcasts, never another instance's unicast. Port isolation is not needed for that; it blocks instance-to-instance traffic that the filters leave open. IPv6 and ICMP between instances: result: see the report | Answered for IPv4 (section 7) |
| 8. What still ignores the proxy | to come | — |

## What the executor had

| Item | Finding | How it was seen |
|---|---|---|
| Claude Code | 2.1.345, `/usr/bin/claude`; access by **subscription**: a long-lived OAuth token (`CLAUDE_CODE_OAUTH_TOKEN`, the `claude setup-token` form) held in a 0600 file that `containers/common/forge-agent` exports to the agent process only | `claude --version`; `sed -n 1,40p containers/common/forge-agent`; the file was only tested for the format of a long-lived subscription token with a `grep -c` on its first characters (prints `1`), never displayed; `ls ~/.claude/.credentials.json` does not exist |
| Codex | 0.174.0, `/usr/bin/codex`; **no access**: no `~/.codex/auth.json`, no key in the environment | `codex --version`; `ls -la ~/.codex` shows `config.toml` (no credential), `AGENTS.md`, `agents`, `skills`, `tmp` |
| OpenCode | 1.19.6, `/usr/bin/opencode`; **no access**: no `~/.local/share/opencode/auth.json`, no key in the environment; `~/.config/opencode/opencode.json` holds no provider | `opencode --version`; `ls -la ~/.local/share/opencode` |
| Incus | 6.0.5, qemu and lxc drivers, `dir` storage pool, bridge `incusbr0` (10.15.230.1/24), `/dev/kvm` present, `sudo` without a password. Nested Incus: containers work, a VM starts but its guest does not become usable in a useful time. A container (`images:ubuntu/24.04/cloud`) was running with an address in under 15 s and answered `incus exec`. In a later run (sub-task 2) one VM got its lease after about 5 minutes and the Incus agent answered after about 7 minutes. Earlier, a VM (same image, and a cached Ubuntu image) reached `RUNNING` under qemu with `/dev/kvm` (`vmx` present, `kvm_intel nested = Y`, `/dev/vhost-vsock` present), but in five runs the Incus agent never answered (`Error: VM agent isn't currently running`) over 5 to 10 minutes of polling; with `-c security.secureboot=false -c limits.cpu=2 -c limits.memory=2GiB` the guest got an IPv4 lease after about 5 to 7 minutes and the agent was still absent at 10 minutes. The cause was not found. For the next sub-tasks: a nested VM is **slow to boot or not reachable through `incus exec`** here, and the container half of questions 5 and 7 can be run, and the VM half too if one waits (about 7 minutes in a later run, sections 5 and 7). All probe instances were deleted (`sudo incus list` is empty) | `sudo incus info`; `ls /dev/kvm`; `sudo incus list` |

What this means for the rest: the only real credential here is the Claude
subscription. Everything that needs an OpenAI credential (Codex, OpenCode on
OpenAI) is tried with a dummy credential against a stub, and is marked
accordingly. No credential was created, copied or moved for this findings
document.

## How the tests were done

- Everything ran in this executor, a disposable Incus VM. Nothing of the
  product was changed. The two small programs below live in the session's
  temporary folder, outside the clone; they are not committed and were stopped
  at the end (`pgrep -af 'relay.mjs|denyproxy.mjs'` returns nothing).
- **A stub relay** (Node, about 60 lines): listens on `127.0.0.1`, logs for each
  request the method, the path, the **names** of the request headers, the
  model name and the body size — never a value, never a body — and answers
  itself, with no call to a provider: an Anthropic Messages stream (`/v1/messages`)
  or an OpenAI Responses stream (`/v1/responses`) holding the word `stub-ok`.
  It can also answer a canned status. It lets a tool be tried with a dummy
  credential without any provider seeing it.
- **A forwarding relay** (the same program in another mode): passes the request
  to `api.anthropic.com` over TLS as received, streams the answer back chunk by
  chunk, and logs the response header names, the time to the first byte, the
  number of chunks, the largest gap between two chunks and the duration.
- **A refusing proxy** (Node, about 10 lines): an HTTP proxy that logs the host
  asked for (`CONNECT host:port`) and answers `403` to everything. A tool run
  with `HTTPS_PROXY`/`HTTP_PROXY` on it shows the hosts it tries to join, and
  whether it works when they are refused.
- Each tool ran with its own temporary home (`HOME`, `CODEX_HOME`,
  `XDG_*_HOME`), never the executor's, so that no setting or credential of the
  executor leaked in and none was written to it.
- Online documentation was reachable from the executor (`curl` returned `200`
  for `code.claude.com`, `platform.claude.com`, `developers.openai.com`,
  `opencode.ai`), so every documentation point below was read, not guessed.
  The pages are cited by name; they change, and the reading is dated
  2026-12-24.
- Where a point needed a credential the executor does not have, it says
  **not verified, because** and what would be needed.

## 1. Each tool and an API address

Common to the three tools, measured:

- A tool is given a plain `http://127.0.0.1:<port>` address and sends its
  request there: the stub saw it, with no TLS. Only the loopback address was
  tried, not a LAN address; no check of the address (scheme, host) was seen in
  any tool, and the documentation of Claude Code says a gateway at `localhost`
  "doesn't work for SSH sessions" only because the remote machine is not the
  gateway's host (`llm-gateway-connect`).
- **A tool sends its gateway traffic through `HTTP_PROXY`.** With
  `HTTP_PROXY`/`HTTPS_PROXY` set to the refusing proxy and `NO_PROXY` unset, a
  plain-HTTP gateway address was asked of the proxy (`CONNECT 127.0.0.1:8899`,
  `HTTP 127.0.0.1:8899` in the proxy log) and the tool got a `403`: Claude Code
  `Failed to authenticate. API Error: 403 status code (no body)`, Codex
  `unexpected status 403 Forbidden`, OpenCode `Error: Forbidden`; the gateway
  saw nothing (zero requests). With `NO_PROXY=127.0.0.1` the same commands
  reached the gateway. A project in strict mode sets `HTTP_PROXY`, so the
  gateway address has to be in `NO_PROXY` (OpenCode's documentation says its
  CLI adds the loopback addresses itself; the other addresses are the
  caller's).
- **A dummy credential is not checked by the tool.** Each tool sent the request
  with a made-up credential and failed only when the stub, or a provider,
  answered with a refusal. The one failure seen locally is Claude Code with no
  credential at all: `Not logged in · Please run /login`.
- **The tools keep working when the other hosts are refused**: see each tool
  below.

### Claude Code 2.1.345

| Point | Finding | Evidence |
|---|---|---|
| Setting | `ANTHROPIC_BASE_URL` (environment, or the `env` block of a settings file). Documented as the variable "that points Claude Code at the gateway" | `llm-gateway` page; measured: the stub saw `POST /v1/messages` |
| Plain-HTTP address | Accepted | `ANTHROPIC_BASE_URL=http://127.0.0.1:8899 claude -p "say ok" --model claude-haiku-5-5` printed `stub-ok` (the stub's answer) with a dummy key |
| Subscription | **Works**, through a relay that forwards. With only `ANTHROPIC_BASE_URL` set and the subscription token as the credential, the request carries the subscription in `Authorization`, with the OAuth capability inside `anthropic-beta`. The documentation: "Setting only that variable … doesn't replace the subscription … Gateways that pass this traffic on to Anthropic must forward `Authorization` and the OAuth capability in `anthropic-beta`" | The forwarding relay (section 4) returned `200` and the answer `pong` for `claude -p "Reply with the single word: pong"`; the stub saw an OAuth capability in `anthropic-beta` (`oauth` found in the value) with the dummy OAuth token |
| Key | **Works**: `ANTHROPIC_API_KEY` is sent as `x-api-key` | stub: `x-api-key` present, no `authorization` |
| Gateway credential | `ANTHROPIC_AUTH_TOKEN` is sent as `Authorization: Bearer …` and, measured, **without** the OAuth capability in `anthropic-beta`; the documentation: while a gateway credential variable is active Claude Code "keeps a saved claude.ai login on the machine but doesn't send it with those requests". So a gateway that wants to carry the subscription must add that capability itself | stub: `authorization` present, `oauth` absent from `anthropic-beta` (and present with `CLAUDE_CODE_OAUTH_TOKEN`) |
| Identification headers (names) | `user-agent`, `x-app`, `x-claude-code-session-id`, `x-stainless-arch`, `x-stainless-lang`, `x-stainless-os`, `x-stainless-package-version`, `x-stainless-retry-count`, `x-stainless-runtime`, `x-stainless-runtime-version`, `x-stainless-timeout`, `anthropic-version`, `anthropic-beta`, `anthropic-dangerous-direct-browser-access`, then `authorization` or `x-api-key`. A subagent's request also carries `x-claude-code-agent-id` (documentation, not seen). Before the first request the tool sends `HEAD /api/hello` with no credential header | Request header names logged by the stub and by the forwarding relay. Gateway hint headers (`x-claude-code-request-class` and others) are off for a custom base URL unless `CLAUDE_CODE_GATEWAY_HINT_HEADERS=1` (documentation, `llm-gateway-protocol`) |
| Dummy credential | Accepted without a check, in the three forms (`CLAUDE_CODE_OAUTH_TOKEN`, `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_API_KEY`): each ran and sent its request. No credential at all: exits with `Not logged in · Please run /login`. In an interactive session the documentation says a key in `ANTHROPIC_API_KEY` is shown once for approval (not tried: no terminal) | Three runs against the stub, then a run with none |
| Renewal | The token in use here is the one-year form: the documentation says `claude setup-token` makes "a one-year OAuth token" and "does not save the token anywhere"; there is **no renewal** during that year. A `/login` login, instead, is refreshed by the tool at `platform.claude.com` ("OAuth token exchange, refresh, and revocation also go to this host"), and stored in `~/.claude/.credentials.json` (mode 0600) on Linux. Another program could do the renewal only for the `/login` form by writing that file, which the documentation does not offer as an interface; the documented hooks are `apiKeyHelper` (a script the tool re-runs, interval `CLAUDE_CODE_API_KEY_HELPER_TTL_MS`) and the credential variables | `authentication` and `network-config` pages; `ls ~/.claude/.credentials.json` does not exist here |
| Other hosts | Measured, with the refusing proxy and a custom base URL: only `api.anthropic.com:443` was asked (2 to 6 times per run), and the tool answered normally with it refused. With `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1` the proxy saw **nothing**. Documented hosts: `api.anthropic.com` (API, feature flags, telemetry), `claude.ai` and `platform.claude.com` (sign-in, refresh), `downloads.claude.ai` (installer and updates), `storage.googleapis.com` (plugins), `mcp-proxy.anthropic.com` (claude.ai connectors). `DISABLE_AUTOUPDATER=1` stops updates; `DISABLE_TELEMETRY=1` stops telemetry | Four runs against the stub: dummy OAuth token (6 requests to the proxy), dummy bearer (2), dummy key (3), dummy key with `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1` (0); `env-vars` and `network-config` pages |

### Codex 0.174.0

| Point | Finding | Evidence |
|---|---|---|
| Setting | `openai_base_url` in `config.toml` for the built-in provider (`-c openai_base_url=…` on the command line works), or a `[model_providers.<id>]` with `base_url`, `env_key`, `http_headers`, `env_http_headers`. For a ChatGPT login, the backend address is `chatgpt_base_url`. A project's `.codex/config.toml` **cannot** set these (documentation: project files "can't override settings that redirect credentials … or change provider auth") | `config-advanced` page; measured below |
| Plain-HTTP address | Accepted: `codex exec -c openai_base_url=http://127.0.0.1:8899/v1 "say ok"` printed `stub-ok`. The tool first tries a WebSocket upgrade (`GET /v1/responses` with `Upgrade`, `openai-beta`, `sec-websocket-*`) and, when the relay does not answer `101`, falls back to `POST /v1/responses` | stub log: several `GET /v1/responses` then `POST /v1/responses`, status `200` |
| Key | `CODEX_API_KEY` in the environment is sent as `Authorization`. `OPENAI_API_KEY` in the environment alone is **not** sent: the request carried no `authorization` and the tool did not complain (documentation: the key comes from `codex login --with-api-key`, stored in `auth.json`) | Stub, run with `CODEX_API_KEY`: `authorization` present. Run with `OPENAI_API_KEY` or nothing: absent |
| No credential | The tool ran and sent its request with **no credential header** at all. A gateway that adds the credential therefore needs nothing set on the tool side | Stub run with no key: answer `stub-ok`, no `authorization` |
| Subscription | ChatGPT sign-in, kept in `~/.codex/auth.json` or the system keyring. **Not verified with a real login**: none exists here. With a hand-made unsigned `auth.json` in a temporary `CODEX_HOME` (`auth_mode` `chatgpt`, a made-up account id, tokens that are unsigned dummy strings), the tool accepted it without a signature check and sent `authorization` and `chatgpt-account-id` (plus `originator`, `version`, `user-agent`, and `oai-product-sku` on plugin calls) to `{chatgpt_base_url}/wham/accounts/check`, `/codex/models`, `/ps/plugins/installed`, `/codex/analytics-events/events`; the model call did not complete against the stub (the run ended with `workspace routing discovery failed` after the stub answered `404` to those routes). Which headers the model call itself carries under a subscription is **not verified** | Stub log of that run |
| Identification headers (names, API-key mode) | `version`, `originator`, `user-agent`, `session-id`, `thread-id`, `x-client-request-id`, `x-codex-window-id`, `x-codex-turn-metadata`, `x-codex-beta-features`, `x-codex-exclude`, `x-codex-exclude-stream-fields`, `x-openai-internal-codex-responses-lite`, then `authorization` | Stub log, POST |
| Dummy credential | Accepted without a check (the dummy `CODEX_API_KEY` and the unsigned `auth.json` above) | Same runs |
| Renewal | ChatGPT tokens are refreshed by the tool during use, before they expire (documentation: "Codex refreshes tokens automatically during use"), at `auth.openai.com/oauth/token` (the string is in the binary: `grep -c -a -F 'auth.openai.com/oauth/token'` returns `1`). The documentation describes copying `auth.json` to another machine and letting the tool refresh it there; another program refreshing it is not an interface of the tool. An API key does not expire | `auth` page; binary string; not verified live |
| Other hosts | Measured, refusing proxy, API-key mode: `ab.chatgpt.com:443` (analytics), `api.github.com:443`, `github.com:443`; all refused, the tool finished its task. The binary also holds `chatgpt.com/backend-api` (subscription), `auth.openai.com` (refresh), `api.github.com/repos/openai/codex/releases/latest` (update check; the forge's own `config.toml` already sets `check_for_update_on_startup = false`) | Proxy log; `strings` on the binary |

### OpenCode 1.19.6

| Point | Finding | Evidence |
|---|---|---|
| Setting | In the config file, `provider.<id>.options.baseURL` (the form 1.19.6 accepted: tried with `anthropic`). The current documentation shows a newer form, `providers.<id>.settings.baseURL`, and a `headers` and `env` per provider; **the newer form was not tried** here | `opencode.ai/docs/providers`; measured with `OPENCODE_CONFIG` pointing to a temporary file holding `{"provider":{"anthropic":{"options":{"baseURL":"http://127.0.0.1:8899/v1"}}}}` |
| Plain-HTTP address | Accepted: `opencode run -m anthropic/claude-haiku-5-5 "say ok"` printed `stub-ok` | stub log: `POST /v1/messages`, `200` |
| Key | `ANTHROPIC_API_KEY` is sent as `x-api-key`. A key can also be stored in `auth.json` in the data folder, or given as `OPENCODE_AUTH_CONTENT` (a string in the binary) | Stub log |
| Subscription | The documentation lists a **ChatGPT** sign-in (OpenAI provider) and a "Claude Agent" provider that runs Claude Code on the machine; there is no direct Claude subscription path in the tool. **Not verified**: no login exists here | `providers` page |
| Identification headers (names) | `user-agent`, `anthropic-version`, `anthropic-beta`, `x-opencode-session-id`, `x-session-affinity`, `x-session-id`, then `x-api-key` | Stub log |
| Dummy credential | Accepted without a check | Same run |
| Renewal | The binary holds `auth.openai.com/oauth/token`, i.e. the ChatGPT sign-in is refreshed by the tool; keys are static. **Not verified live** | `strings` on the binary |
| Other hosts | Measured, refusing proxy: `models.opencode.ai:443` (model catalogue; gone with `OPENCODE_DISABLE_MODELS_FETCH=1`) and `registry.npmjs.org:443` (still asked with that variable set). Both refused, the tool finished its task. `autoupdate` is a config key (`"autoupdate": false`) and `OPENCODE_DISABLE_AUTOUPDATE` exists. The binary also holds `opencode.ai` (its own service) | Proxy log, two runs |

## 2. What a provider answers

Documentation first. No overload, quota or refusal was provoked, and none was
met during the tests of this document (the forwarding relay's log of the real
session in section 4 holds only `200` answers).

| Case | Anthropic (Claude Code, key or subscription) | OpenAI (Codex; OpenCode on OpenAI) |
|---|---|---|
| Overload | `529`, error type `overloaded_error`; "A 529 is not your usage limit and doesn't count against your quota". Claude Code retries it with a backoff (`CLAUDE_CODE_OVERLOADED_RETRY_*`) and ends with `API Error: Repeated 529 Overloaded errors` | `503`, type `service_unavailable_error`, code `server_is_overloaded`; `Retry-After` "may be present" |
| Quota, key | `429` `rate_limit_error`. A rate limit carries `retry-after` (seconds) and `anthropic-ratelimit-{requests,tokens,input-tokens,output-tokens}-{limit,remaining,reset}`; the `-reset` values are RFC 3339 times. A spend-cap `429` has **no** `retry-after` and keeps failing until access resumes | `429` with a code: `rate_limit` (temporary: `Retry-After`, `retry-after-ms`, `x-ratelimit-{limit,remaining,reset}-{requests,tokens}`, resets given as durations such as `1s`, `6m0s`), or a quota/spend/credit code (`credit_balance_exhausted`, `organization_spend_limit_exceeded`, `insufficient_quota` as type) for which "retrying … won't restore API access"; no reset time is given for those |
| Quota, subscription | The message `You've hit your session limit · resets 3:45pm` (or weekly, Opus, Sonnet); the tool decides from `anthropic-ratelimit-unified-*` headers. A normal `200` answer of the real session carried these header names: `…-unified-status`, `-reset`, `-7d-status`, `-7d-reset`, `-7d-utilization`, `-representative-claim`, `-overage-status`, `-overage-disabled-reason`, `-usage-scopes`, `-fallback-percentage`; the documentation tells a gateway to forward `anthropic-ratelimit-unified-*` and `x-should-retry` unchanged. The format of the reset value was not recorded | ChatGPT limit: the Codex binary holds the strings `usage_limit_reached` and `resets_at`; OpenAI's published pages do not describe the body. **Not verified** |
| Refused credential | `401`, `authentication_error` ("an API key that's malformed, revoked, or expired"). Claude Code shows `Invalid API key · Fix external API key`; with an expired subscription login, `Login expired` / `Login reached its time limit` | `401` with `Incorrect API key provided` or `Invalid Authentication`; also `401` for an IP not allowed |
| Other | `request-id` header on every answer; an error can arrive **inside** a `200` stream (SSE error event) | — |

For OpenCode there is no answer of its own: it relays the configured
provider's, so the Anthropic or OpenAI column applies.

Sources: `platform.claude.com/docs/en/api/errors`, `…/api/rate-limits`,
`code.claude.com/docs/en/errors`, `…/llm-gateway-protocol`;
`developers.openai.com/api/docs/guides/error-codes` and `…/rate-limits`.

## 3. The shortest request, outside the tool, with the same credential

**Not tried**, for both credentials of the executor, and the reasons are
different.

- **A key**: not verified, because the executor holds no API key (Claude
  Console or OpenAI) and none may be created for a findings document. What
  the documentation says a raw request must carry, for the Anthropic API:
  `x-api-key` (or `Authorization`), `anthropic-version`, a JSON body with
  `model`, `max_tokens` and `messages`. Its cost is the tokens of that body
  and the answer; for scale, the request Claude Code itself sent for the
  one-word answer in section 1 had a body of 11.7 KB and a 2.4 KB answer
  (forwarding relay log: `blen`, `bytes`).
- **The subscription**: not tried, because the provider's documentation does
  not allow a program other than its own tool to carry it. The Claude Code
  page "Legal and compliance" says: "Anthropic does not permit third-party
  developers to … route requests through Free, Pro, Max, or Ultra plan
  credentials on behalf of their users. Moreover, developers may not collect,
  store, or intermediate Claude.ai credentials or session tokens", and that
  developers building products should use API key authentication; it adds
  that this does not stop "an end user from signing in to the unmodified
  Claude Code binary with their own Claude subscription". What the tests of
  this document did is the permitted shape: the request in section 4 is
  Claude Code's own, sent by the unmodified tool; a relay passed it on
  unchanged. Whether a gateway that holds the subscription credential and adds
  it to a request is "intermediating" it is a question for the provider, not
  one the executor can answer by trying. For OpenAI's ChatGPT subscription
  the terms were not read for this document (no credential to try with):
  **not verified**.

## 4. A long answer through a relay

**Cost, said before the run**: one `claude -p` session on the executor's own
subscription, model `claude-haiku-5-5`, 9 user turns fed on the standard input
(`--input-format stream-json`) at 450-second intervals so that the session
stays open one hour: 8 turns of about 500 words and a last one of about 2500
words. 9 requests; the request body grows from 11.8 KB to 53 KB; about 9 000
output tokens in all. That is small next to one ordinary mission of the executor (a mission is tens of requests with a context of tens of thousands of tokens); no measure of a mission was taken for this document.
(A first attempt, which asked the model to run `sleep 540` seven times, ended
after one sleep, because the model stopped early; it lasted 9 minutes and is
not counted.)

**What ran.** The relay was the forwarding relay of "How the tests were done",
on `127.0.0.1`, between `claude` (`ANTHROPIC_BASE_URL` set to it, the
executor's own subscription token as the credential, in memory) and
`api.anthropic.com`. It does not buffer: it writes each chunk it receives to
the tool at once. A small reader on the tool's standard output stamped the
arrival time of every text delta (size only, no text). The session started on
2026-12-24 at 00:14:12 UTC and its last event came 3 629 s (60.5 min) later.

| Turn | Request body | Time to first byte (relay) | Chunks relay → tool | Longest silence between two chunks (relay / tool side) | Duration |
|---|---|---|---|---|---|
| 1 to 8 (about 500 words each) | 11.8 KB growing to 48 KB | 424 to 543 ms | 232 to 254 | 0.94 to 1.33 s / 0.94 to 1.33 s | 6.6 to 8.5 s |
| 9 (about 2500 words) | 53 KB | 534 ms | 1 227 | 1.16 s / 1.16 s | 28.8 s |

Evidence: the relay log (`ttfb`, `chunks`, `maxgap`, `dur` for each
`POST /v1/messages`, all `200`, no error) and the reader's log (text deltas per
turn: 235 to 253 for turns 1 to 8, 1 225 for turn 9; the same count as the
relay's chunks to within a few). Every answer reached the tool as it was
produced, the arrival times of the text deltas spread over the whole duration
of the answer (6 to 8 s, and 28 s for the long one), none of them cut, and
the gaps of about 1.2 s are the model's own pauses (the relay saw the same
gaps). The idle time between turns was 450 s; the session kept working across
it, so an idle gap of that length through the relay did not break it. Claude
Code's own watchdogs (180 s without a byte, 300 s without an event, by the
documentation) were never close to firing.

What this does **not** show: the answers were short for a streaming test (the
longest took 29 s); a long reasoning pause with only `ping` events, a
minutes-long tool-generation stream, and the Codex and OpenCode transports
(Codex tries a WebSocket first) were not tried. The documentation's rule for
a gateway is the same as what the relay did: "If your gateway buffers a
response until it is complete, Claude Code stalls", and keep-alive `ping`
events must pass for long thinking pauses (`llm-gateway-protocol`, "Streaming").

## 5. The bridge DNS

**Short answer.** Yes, with one raw line. Incus 6.0.5 has no typed key that
stops a bridge's name service while keeping the DHCP; `raw.dnsmasq` does it:

    incus network set <bridge> raw.dnsmasq=port=0

dnsmasq, the program Incus runs for the bridge, then keeps the DHCP and opens
no port 53. A fixed address per instance, without DHCP, was therefore not
needed and not tried (its cost is not measured here).

Everything ran on a throwaway bridge (`ipv4.address=10.99.77.1/24`, own
subnet, own access rule; the project's networks and rules were not touched),
with Ubuntu 24.04 containers and one VM. The DNS query is a 30-line Python
program that sends one `A` question for `example.com` over UDP and over TCP and
waits 3 s (no resolver tool is installed in the images).

| # | Setting of the bridge | Query to | UDP | TCP |
|---|---|---|---|---|
| 1 | `dns.mode=none`, NAT off | the bridge (`10.99.77.1`) | answer, 2 records | answer |
| 2 | `dns.mode=none`, NAT off | the bridge, the name of another instance | answer, 1 record (why `none` still gives it was not looked at) | answer |
| 3 | `dns.mode=none` + `raw.dnsmasq=port=0`, NAT on, no rule | the bridge | no answer (timeout) | connection refused |
| 4 | same | the outside (`1.1.1.1`) | answer (NAT, no rule: expected) | answer |
| 5 | NAT on, access rule with a default `reject` for egress, DNS service on | the bridge | **answer** | **answer** |
| 6 | same | the outside | no answer | refused |
| 7 | the same rule + `raw.dnsmasq=port=0` | the bridge | no answer | connection refused |
| 8 | same | the outside | no answer | refused |

How to read it:

- Lines 1 and 2 say `dns.mode=none` is **not** what is wanted: with it the
  bridge still answered, for an outside name and for the name of another
  instance (why it gives that name was not looked at), and dnsmasq still
  listens (`ss -ulnp` shows dnsmasq on `10.99.77.1:53`) and forwards to the
  host's resolver.
- Lines 5 and 7 are the point of the design (section 6.3): `nft list ruleset`
  shows `iifname "fbtest0" udp dport 53 accept` and the same for `tcp`, in the
  `aclin` chain, **before** the jump to the access rule. A rule cannot stop the
  bridge's port 53; only the bridge's own service can (line 7).
- Line 6 and 8: the outside is refused by the rule itself (the rule has no
  `allow` for port 53). Lines 7 and 8 were also run from a VM (root, Ubuntu 24.04,
  secure boot off): bridge and outside, no answer on UDP, refused on TCP;
  `getent hosts example.com` returned 2 (no name).
- The DHCP is kept: with the line set and the rule on, a new container
  (`incus launch`) and a VM got a lease (`/run/systemd/netif/leases`
  shows `ADDRESS`, `ROUTER`, `SERVER_ADDRESS`). The lease carries **no `DNS`
  field** when `port=0` is set: dnsmasq does not advertise a name server it
  does not run, so the instance does not even know where to ask.
- Applying the setting restarts the bridge's dnsmasq; instances already
  running kept their address.

Limits: Incus 6.0.5 only; `raw.dnsmasq` is a raw escape (Incus does not
validate it, and a typo in it stops the bridge's dnsmasq: a later brief should
set it from the same place that creates the bridge and check the lease
afterwards). A newer Incus may have a typed key; not checked.

## 6. A VM through the proxy

To come (sub-task 3 of the ticket).

## 7. The address of an instance

Setup, all on the throwaway bridge of section 5 (own subnet, own access rule
with a default `reject`; nothing of the project changed). Four Ubuntu 24.04
containers and one VM (`fbv1`, Ubuntu 24.04, 2 cpu, 2 GiB, secure boot off,
only one VM at a time). On each instance's NIC: `security.mac_filtering=true`
and `security.ipv4_filtering=true`. Roles: **A** the attacker (a container,
then the VM, with root), **O** an observer that records frames, **V** a
stand-in for the proxy (a container at `10.99.77.10`), **F** another instance.
The tests use two small Python programs sent into the instances (`AF_PACKET`
raw sockets, no tool to install): one sends a UDP datagram or an ARP reply
claiming an address, the other lists the frames that arrive on the interface
(source and destination MAC, type, IP source and destination).

### 7.1 Taking an address or a MAC

The same five tests, first with **no filter** (control), then with the
filters. "Seen" means O recorded the frame.

| Test (from A, root) | No filter | With the filters, A a container | With the filters, A a VM |
|---|---|---|---|
| T0 UDP from its own assigned address | seen | seen | seen |
| T1 add V's address (`ip addr add`) and send UDP from it | **seen** (source = V's address) | not seen | not seen |
| T1b same with F's address | — | — | not seen |
| T2 broadcast an ARP reply "V's address is at my MAC" | **seen** | not seen | not seen (V's and F's address) |
| T3 take V's MAC (`ip link set address`), send UDP | **seen** (source MAC = V's) | not seen | not seen |
| T4 use an unassigned address (`10.99.77.200`) | **seen** | not seen | not seen |

- The filters are `nft` rules on the host side of the instance's interface,
  `bridge` family (`nft list ruleset`): `ether saddr != <the MAC> drop`,
  `arp saddr ether != <the MAC> drop`, `arp saddr ip != <the address> drop`,
  `ip saddr != <the address> drop`, `ether type != { ip, arp, ip6 } drop`
  (DHCP from `0.0.0.0` to port 67 is the only exception). They hold on the
  host, so root in the container or the VM cannot remove them, which is what
  T1 to T4 show for the VM.
- Without a filter an instance can poison its neighbours: in the control, once
  A had broadcast the false ARP reply, O sent its UDP to V **to A's MAC**, and
  A saw it. With the filters the false reply does not leave A.
- `security.ipv4_filtering` does not need a static `ipv4.address`: with only
  the two security keys and no address on the NIC, Incus pinned the rules to
  the address dnsmasq handed out (`10.99.77.2` in the test, in the `ip saddr !=`
  rule). A static one, as used in the other tests, is not required.
- Boot of the VM: `RUNNING` at once, the lease after about 5 minutes, the
  Incus agent answering `incus exec` after about 7 minutes (this run).
  Sub-task 3 should plan for it.

### 7.2 Reading another instance's traffic

A listens on its interface (`AF_PACKET`, all frames; for the VM also
`ip link set <interface> promisc on`, as root) while O and V talk to each
other (UDP both ways, the first one preceded by ARP). Frames A recorded that
were **not** addressed to A:

| A (no port isolation) | O and V UDP, unicast | Broadcast |
|---|---|---|
| a container, no filter | **not seen** | seen (ARP "who has" of O) |
| a VM, promiscuous, with the filters | **not seen** | seen (the same ARP request) |

The bridge learns each MAC and sends unicast only to its port, so reading the
others needs a false ARP reply (T2): in the control a poisoned O sent its
traffic to A. The filters stop that; the broadcast stays readable (ARP
requests carry only addresses and MACs).

### 7.3 Port isolation

`security.port_isolation=true` on a NIC (native bridge, set on a stopped
instance; `bridge link` shows `isolated on`). Two isolated instances A and O,
one not isolated V (the stand-in for the proxy):

| Path | Result |
|---|---|
| A to O (both isolated), UDP | **not seen** by O |
| A (isolated) to V (not isolated), UDP, and V to A | seen both ways, ARP included |
| V's broadcast, seen by A (isolated) | seen |

So the isolation is **not necessary** for "an instance does not read another's
traffic": the first answer (filters and the learning bridge, 7.2) already
holds without it. What it adds is that an instance cannot **send** to another
instance at all (no scan, no connection to a port another instance opens), and
what it breaks is exactly that: any traffic between two isolated instances,
including a service one instance would offer to another on the bridge. The
proxy, being not isolated, stays reachable by all, and the bridge itself
(DHCP, the proxy port) too. Not tested: port isolation on a VM (it is the same
bridge setting on the VM's port; a VM restart costs about 7 minutes here).

### 7.4 What this means for the design

No measured IPv4 result reopens points 2, 5 or 9 of section 11 of
`reseau-et-proxy-design.md`: the address filters held for a container and for
a VM, so the argument of point 9 (an instance is known by its address, held
by the host) is not undone; point 5 (the gateway test) and point 2 (the tool
fallback) are not touched by sections 5 and 7. This document does not decide
any of them. IPv6 frames and ICMP between instances: result: see the report.

## 8. What still ignores the proxy

To come (sub-task 3 of the ticket).

## What could not be verified

- Codex and OpenCode with a real credential (key or subscription): none in
  the executor. Needed: an OpenAI key or a ChatGPT login in a temporary
  `CODEX_HOME` / `XDG_DATA_HOME`, then the same stub runs and one relay run.
- A subscription call under Codex (headers of the model call) and a
  subscription refresh under Codex or OpenCode: same reason.
- A real overload, quota or refused-credential answer of any provider: they
  are not provoked. The reset-time value of the Anthropic subscription header
  and the body of the ChatGPT limit answer stay undocumented here.
- The shortest request outside the tool, with a key or a subscription
  (section 3).
- A gateway address that is not loopback (a LAN address): only
  `127.0.0.1` was tried.
- OpenCode's newer configuration form (`providers.<id>.settings.baseURL`).
- Long answers through a relay with Codex or OpenCode (section 4 covers
  Claude Code only), and Codex's WebSocket transport through a relay (the
  stub refused the upgrade and the tool fell back to `POST`).
- Port isolation on a VM, the filters on a VM without a static address, and `security.ipv6_filtering`: not tried (the bridge had no IPv6 address).
- A fixed address per instance without DHCP (question 5, second branch): not needed, so not measured.
- Questions 6 and 8: to come.
