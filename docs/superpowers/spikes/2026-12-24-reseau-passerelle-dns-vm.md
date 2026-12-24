# Findings: the network — tools through a gateway, the bridge DNS, a VM through the proxy

Ticket T-157, brief `reseau-constat-passerelle-dns-vm.md` (brief 1 of the design
`reseau-et-proxy-design.md`, section 7). A findings document, no product code:
nothing in the product changes here (not the proxy, not the access rules, not
what is copied into an instance). The next network briefs are written on these
answers. The document was written in three steps (three sub-tasks of the
ticket); this version holds the eight questions.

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
| 6. A VM through the proxy | A VM with only "the proxy, the DHCP, the host API port" ran a current project: `apt`, `git clone`, `npm install` and the 1 285 tests of Express, a Docker pull, a Docker build, a container that reaches out, Maven, Gradle and Chrome. Each needed a setting that points it at the proxy; without it the command failed with an error (no name service, no other way out); the two timed, Maven and Gradle, took 15 s and 74 s to fail. The Docker build and the containers need `proxies` in `~/.docker/config.json`, on top of the daemon's setting. Through the proxy a download ran at 36 to 58 MB/s in six of seven runs (one run: 0.68 MB/s, cause not found), against 52 to 251 MB/s direct from a container of the same bridge. Root in the VM tried other ports and hosts, UDP, ICMP, a second address, another MAC, the proxy as a gateway and Docker's host network: nothing got around the rule | Answered (section 6) |
| 7. The address of an instance | With `security.mac_filtering` and `security.ipv4_filtering`, a container and a VM (root) could not take another instance's address, the proxy stand-in's address, an unassigned address or another instance's MAC: none of the frames reached the other side; ARP spoofing, which poisons a neighbour without the filters, did nothing. Listening (promiscuous for the VM) showed only broadcasts, never another instance's unicast. Port isolation is not needed for that; it blocks instance-to-instance traffic that the filters leave open. IPv6 and ICMP between instances: not described in this document (the mission's report holds it) | Answered for IPv4 (section 7) |
| 8. What still ignores the proxy | With the proxy variables only, `git`, `curl` and `npm` go out (`apt` has its own file, as `aptConf` writes it); Node's own `fetch` needs `NODE_USE_ENV_PROXY=1` **and** a Node that reads it (Node 24.24.0 does, Ubuntu's Node 18.19.1 does not; the versions between were not tried); Java, Maven and Gradle read none of the variables and need JVM properties (`JAVA_TOOL_OPTIONS`, or a file per tool); Docker needs its daemon setting and `~/.docker/config.json`; Chrome works with the lowercase variables or `--proxy-server`. Everything else stays closed: other ports, UDP, ICMP, ssh. Each failure is an error, not a silent hang; the two timed failures took 15 s (Maven) and 74 s (Gradle), the others were not timed | Answered (section 8) |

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

**Short answer.** A VM whose only way out is "the proxy, the DHCP, the host's
API port" works for a current project: `apt`, `git clone`, `npm install` and
its 1 285 tests, Docker pulls, a Docker build and a container that reaches
out, Maven, Gradle and Chrome all ran, **each one after a setting that tells
it where the proxy is** (section 8 lists the setting per tool). Without the
setting the same command fails closed: the VM has no name service and no
other way out. Root in the VM did not get around the rule (6.4). The proxy
path carried 36 to 58 MB/s in six of seven timed downloads, against 52 to
251 MB/s direct from a container of the same bridge (6.5).

### 6.1 Setup

Everything on a throwaway bridge `fbq6` (own subnet `10.99.77.0/24`, NAT on,
no IPv6, `raw.dnsmasq=port=0` set after the creation, which is the section 5
setting; creating the bridge with the line in the same command hung and the
command had to be killed, so it is set afterwards). The project's networks,
rules and instances were not touched. One proxy stand-in and one VM, removed
at the end.

- **The proxy stand-in** is a container `fbq6-proxy` (Ubuntu 24.04, squid
  6.14 from the Ubuntu package) at `10.99.77.2:3128`, with open egress. Its
  squid configuration is the lines of `squidConfig()` in
  `host/src/services/egress/proxy.ts` (the ports `Safe_ports` 80 and 443,
  `SSL_ports` 443, the refusals of `ftp`, of IP literals and of private
  destinations) and, instead of the allowlist, the line the design's "any
  public domain" choice gives: `http_access allow agents !privdst`. It is not
  `forge-proxy`; no relay port, no log file of forge. The bridge has no DNS
  (section 5), so the proxy got its resolver by hand: `resolvectl dns eth0
  1.1.1.1`.
- **The VM** `fbq6-vm` (Ubuntu 24.04 cloud image, 4 cpu, 4 GiB, 25 GiB disk,
  secure boot off), with on its NIC
  `security.acls=fbq6-vm`, `security.acls.default.egress.action=reject`,
  `security.acls.default.ingress.action=reject`, `security.mac_filtering=true`,
  `security.ipv4_filtering=true`, `ipv4.address=10.99.77.50`. The rule
  `fbq6-vm` has three `allow` entries and nothing else (`incus network acl
  show fbq6-vm`): `tcp` to `10.99.77.2/32` port 3128, `udp` to `10.99.77.1/32`
  port 67, `tcp` to `10.99.77.1/32` port 7070 (the host API port; nothing
  listens there in this test, so a connection is *refused*, not timed out).
- `security.ipv6_filtering=true`, which the product puts on a VM
  (`desiredVmProfile`, `host/src/services/incus/objects.ts`), made `incus
  start` fail here: `security.ipv6_filtering requires bridge netfilter:
  br_netfilter kernel module not loaded`. It was unset for the test (the
  bridge has no IPv6 anyway). Whether the module is loaded on a forge host
  was not looked at; see "What could not be verified".
- The VM got its agent after about 4 minutes (`incus exec` answered at
  01:56, start at 01:52). The VM was reached only through `incus exec`.
- Settings put in the VM (what the design's 6.2 would push, written by hand
  here): `/etc/apt/apt.conf.d/95forge-proxy` (the `aptConf` form),
  `/etc/profile.d/forge-proxy.sh` exporting `HTTP_PROXY`, `HTTPS_PROXY`,
  their lowercase forms, `NO_PROXY=127.0.0.1,localhost` and
  `NODE_USE_ENV_PROXY=1` (the `proxyEnv` form), and the Docker daemon
  drop-in (the `dockerDropIn` form). Nothing else, until a row below says so.

Control, before any setting (`bash /root/v0.sh` in the VM):

| Command in the VM, as root | Result |
|---|---|
| `curl -s -m 8 --noproxy '*' https://93.184.215.14` | no answer, exit 28 |
| `getent hosts example.com` | exit 2 (no name) |
| `curl -s -x http://10.99.77.2:3128 -o /dev/null -w '%{http_code}' https://example.com` | `200` |

### 6.2 What was installed and run, through the proxy

Each row ran with the proxy settings of 6.1 and nothing else, unless a
"setting" is named. Times are wall-clock seconds in this nested VM.

| What | Command (in the VM) | Result |
|---|---|---|
| Packages | `apt-get install -y git nodejs npm docker.io maven default-jdk-headless unzip` | installed (Docker 29.1.3, Node 18.19.1, Maven 3.8.7, OpenJDK 21, git 2.43.0). The downloads went through squid (`GET http://archive.ubuntu.com/…`). The command ran from 01:57 to after 02:21 (more than 20 minutes), nearly all of it `dpkg` unpacking: the process stayed in disk wait (`ps` state `D`, `/proc/pressure/io` `avg300` about 9), so that is this nested VM's disk, not the proxy |
| A common project | `git clone --depth 1 https://github.com/expressjs/express.git` | exit 0 (HTTPS through `HTTPS_PROXY`) |
| Its dependencies | `npm install --no-audit --no-fund` | `added 403 packages in 1m`; only the environment variables, no npm setting |
| Its tests | `npm test` | `1285 passing (13s)`, `2 pending` |
| A Docker pull (daemon without the drop-in) | `docker pull alpine:3.20` | fails: `lookup registry-1.docker.io on 127.0.0.53:53: server misbehaving` |
| A Docker pull (daemon with the drop-in) | the same, after `systemctl restart docker` | `Downloaded newer image`, 5 s |
| A Docker build, no Docker proxy setting | `docker build --no-cache -t t1 .` (`FROM alpine:3.20`, `RUN apk add --no-cache curl`, `RUN curl … https://example.com`) | fails at the first `RUN`: `WARNING: fetching https://dl-cdn.alpinelinux.org/alpine/v3.20/main: temporary error`, `curl (no such package)`; 12 s |
| The same build, with `~/.docker/config.json` holding `{"proxies":{"default":{"httpProxy":…,"httpsProxy":…,"noProxy":"127.0.0.1,localhost"}}}` | the same | `build https 200`, `Successfully built`, 13 s |
| A container that reaches out, same file | `docker run --rm t1 sh -c 'curl -sS -m 15 -o /dev/null -w "run https %{http_code}" https://example.com'` | `run https 200` (Docker injected `HTTP_PROXY`, `HTTPS_PROXY`, `NO_PROXY` and the lowercase forms into the container: `env` shows them) |
| The same container, ignoring the variables | `curl --noproxy '*' https://example.com`, then `http://93.184.215.14/` | `Resolving timed out`, then `Connection timed out`: fails closed |
| A container on the VM's own network | `docker run --rm --network host t1 …` direct by IP | `000`; through the proxy `200` |

What the table says: the common project ran as it would on an open network,
with only the variables for `git`, `npm` and `curl`, and the `apt` file. What broke without a
setting is exactly what does not read the variables: the Docker daemon (pull)
and the steps and containers of Docker (until `config.json` has `proxies`).
The legacy builder was used because Ubuntu's `docker.io` has no `buildx`
(`docker buildx version` fails; `docker build --progress` is unknown). BuildKit
was not run (see "What could not be verified").

Through the proxy during the whole session the VM made 1 634 requests and
1.12 GB; the names it reached, from the proxy's log (except `dl-cdn.alpinelinux.org`,
named only by the `apk` message), were
`registry.npmjs.org`, `archive.ubuntu.com`, `security.ubuntu.com`,
`repo.maven.apache.org`, `nodejs.org`, `registry-1.docker.io`,
`production.cloudfront.docker.com`, `dl-cdn.alpinelinux.org` (named by `apk` in
its error message), `services.gradle.org`,
`github.com`, `release-assets.githubusercontent.com`, `dl.google.com`,
`motd.ubuntu.com`. This is the list a closed list would have to hold for this
one project (design 6.2, "closed list").

### 6.3 What the proxy refused

From the VM, with `-x http://10.99.77.2:3128` (the proxy's `http_access`
lines, `proxy.ts`). The proxy log shows each as `TCP_DENIED/403`.

| Request | Result |
|---|---|
| `http://example.com:8080/` | `403` |
| `https://example.com:8443/` (CONNECT) | `000` (tunnel refused) |
| `https://93.184.215.14/` (IP literal) | `000` (tunnel refused) |
| `http://10.99.77.1/` and `http://10.99.77.2/` (private) | `403` |
| `ftp://ftp.debian.org/` | `403` |
| `http://example.com/` | `200` |
| `git ls-remote git@github.com:expressjs/express.git` (ssh, `GIT_SSH_COMMAND` with `ConnectTimeout=8`) | `ssh: Could not resolve hostname github.com: Temporary failure in name resolution` |
| a `CONNECT ssh.github.com:443` sent by a small Python `ProxyCommand` through the proxy | the proxy's log has `TCP_TUNNEL/200 39 CONNECT ssh.github.com:443`; the ssh handshake was not completed by that helper (`Connection closed`) |

### 6.4 Does root in the VM get around the rule?

Run as root in the VM (`bash /root/v5.sh`), with the proxy stand-in's
`net.ipv4.ip_forward=1` for the gateway test, so that a forwarding hole would
not be the proxy's closed door. Each line is one attempt; all of them stayed
closed except the proxy port.

| Attempt as root | Result |
|---|---|
| TCP to the proxy on 22 and 3129; to the bridge on 22 | timeout |
| TCP to the bridge on 7070 | `ConnectionRefusedError` (the rule let it through; no listener) |
| TCP to `1.1.1.1` on 443 and 80, to `93.184.215.14` on 443 | timeout |
| UDP DNS query to `1.1.1.1` and to the bridge | no answer |
| `ping 1.1.1.1`, `ping 10.99.77.2` | no reply |
| `ip addr add 10.99.77.77/24`, connect to the proxy from that source | timeout (the address filter) |
| bind to `10.99.77.2` (the proxy's address) from the VM | `OSError 99` (not an address of the VM) |
| `ip link set enp5s0 address 02:00:00:aa:bb:cc` (down, change, up), then TCP to the proxy | `OSError 101` (network unreachable); with the MAC restored, `CONNECTED` |
| `ip route replace default via 10.99.77.2`, TCP to `1.1.1.1:443` and `93.184.215.14:443` | timeout (the rule looks at the destination address, not the next hop) |
| `docker run --network host` with `curl --noproxy '*'` to an outside address | `000` |
| `ip link set enp5s0 down` then `up` | the proxy answers again (the rule is on the host side of the NIC) |

The rule held on every attempt: nothing reached an address other than the
proxy's port 3128, the bridge's port 67 and port 7070. No bypass was found, so
there is no method to report. Not tried: IPv6 (the bridge has none, and
`security.ipv6_filtering` was refused by this host's missing module); a
packet sent with the VM's own address as source to the proxy's *other*
ports (the rule only opens 3128: the rows above on 22 and 3129 are that
case); the attempts of section 7 (address and MAC spoofing from root, with
the filters on) are not repeated here.

### 6.5 The throughput

One file, `https://archive.ubuntu.com/ubuntu/dists/noble/Contents-amd64.gz`
(51 301 092 bytes), then one other, `https://nodejs.org/dist/v24.24.0/node-v24.24.0-linux-x64.tar.xz`
(32 331 820 bytes), downloaded to `/dev/null` with `curl -s -o /dev/null -w
'%{speed_download}'`:

| From | Path | File 1 (three runs) | File 2 (four runs) |
|---|---|---|---|
| the VM | `-x http://10.99.77.2:3128` (CONNECT) | 0.68, 37.3, 35.8 MB/s | 44.3, 58.4, 52.2, 54.2 MB/s |
| the proxy container | direct, same bridge | 55.0, 51.5, 216.2 MB/s | 241.7, 251.0, 232.1, 103.6 MB/s |
| the executor | direct | 242.1, 100.9 MB/s (a third run exceeded the 90 s limit of the command: not counted) | not run |

Read as: through the proxy, the VM got 36 to 58 MB/s in six of seven runs;
direct from a container on the same bridge, 52 to 251 MB/s in seven runs. The first run
through the proxy took 75 s (0.68 MB/s) and the same file went at 36 to 37
MB/s twice afterwards; its cause was not looked for (a cold path to the
mirror, or the proxy's first connection to a new host, are guesses). The VM's
**own direct** rate could not be measured: the rule forbids a direct path, so
the comparison is "VM through the proxy" against "a container directly". Which
part of the gap is the proxy and which is the VM's NIC (virtio, nested) is not
separated: a test would need a server on the proxy's address on port 3128
only, which was not set up.

### 6.6 What this opens in the design (facts and costs; nothing chosen)

- **Design 6.2, the Docker file.** Docker needs two settings, not one: the
  daemon (a systemd drop-in with the environment; `applyStrictSettings`
  already writes it, `strict.ts`) for pulls, and `proxies` in the Docker
  client's `~/.docker/config.json` for `RUN` steps and for the containers a
  project starts. The 18 December document had this second point as "not
  verified"; it is verified here for the legacy builder of Docker 29.1.3
  (Ubuntu's `docker.io`), not for BuildKit. A file in `~/.docker` is read by
  the user's Docker client: another user, or a project that sets
  `DOCKER_CONFIG`, does not get it (not tried). A container started with its
  own `--env HTTPS_PROXY=` loses it, and then fails closed.
- **Design 6.3, no DNS in the instance.** Nothing that resolves a name by
  itself works: Node 18's `fetch` and `https` (`EAI_AGAIN`), `curl
  --noproxy`, `git@` over ssh (name resolution fails before port 22 is even
  tried), Java without properties. What the proxy resolves works. Each fails with a
  clear error (`EAI_AGAIN`, a failed resolution) rather than hanging; only the
  Maven (15 s) and Gradle (74 s) failures of section 8.3 were timed.
- **Design 6.4, the VM.** The VM rule did not need a second exception beyond
  7070. The `br_netfilter` refusal above means the VM profile as written may
  not start on a host that lacks the module; see "What could not be verified".
- **The time to a usable VM** in a nested executor was about 4 minutes for
  the agent and, for a package install of that size, over 20 minutes of disk wait. A
  mission that boots a VM per executor pays that in this kind of executor; on
  a host with a normal disk it was not measured.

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
  Incus agent answering `incus exec` after about 7 minutes (this run; in section 6 the agent answered after about 4 minutes).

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
any of them. IPv6 frames and ICMP between instances: not described in this document;
the mission's report holds the result (see "What could not be verified").

## 8. What still ignores the proxy

The list of the 18 December findings
(`2026-12-18-tout-le-trafic-par-forge-proxy.md`, section 2) is not redone:
what it established is cited, and only what the design adds is measured. All
measures ran in the VM of section 6, as root, with the rule of 6.1 (so a
program that ignores the proxy fails, and is seen failing) and the proxy
stand-in of 6.1. "Settings" are what the design's 6.2 would have to push;
here they were written by hand, one at a time, to see which one is the one
that matters.

Quick reading of this section:

| Program | Without a setting | What makes it go out through the proxy | Result with it |
|---|---|---|---|
| `git`, `curl`, `apt`, `npm` (Node 18) | the variables are read: they work | `HTTP_PROXY`, `HTTPS_PROXY` (and lowercase), `apt` file | works (6.2) |
| Node 18.19.1 (Ubuntu package) `fetch` and `https` | fails: `EAI_AGAIN` | `NODE_USE_ENV_PROXY=1` is **not** read by this Node | still fails (below) |
| Node 24.24.0 `fetch` and `https` | fails: `EAI_AGAIN` | `NODE_USE_ENV_PROXY=1` with the proxy variables | works |
| Docker daemon (pulls) | fails | the daemon's environment (drop-in) | works |
| Docker `RUN` steps and the containers Docker starts | fail | `proxies` in `~/.docker/config.json` | work |
| A plain Java program | fails: `UnknownHostException` | `-Dhttps.proxyHost` / `-Dhttps.proxyPort` (or `JAVA_TOOL_OPTIONS`) | works |
| Maven 3.8.7 | fails: plugin not resolved | `MAVEN_OPTS`, `JAVA_TOOL_OPTIONS` or `~/.m2/settings.xml` `<proxies>` | works with each of the three |
| Gradle 9.9.4 | fails: `Could not resolve junit:junit:4.13.2` | `JAVA_TOOL_OPTIONS` or `~/.gradle/gradle.properties` `systemProp.*` | works with each of the two |
| Chrome 159 (headless) | fails: `ERR_NAME_NOT_RESOLVED` | the lowercase `http_proxy` / `https_proxy` variables, or `--proxy-server=` | works with each of the two |
| ssh to a name (`git@github.com`) | fails at name resolution | nothing in the design | stays closed |
| Any other TCP or UDP, ICMP | blocked by the rule | nothing | stays closed (6.4) |

### 8.1 Node

`node` 18.19.1 comes from Ubuntu's `nodejs` package, 24.24.0 from the tarball
on `nodejs.org` (fetched through the proxy). The same program, with the proxy
variables and `NODE_USE_ENV_PROXY=1` in the environment:

    node -e 'fetch("https://example.com").then(r=>console.log("fetch status",r.status)).catch(e=>console.log("fetch error",e.cause&&e.cause.code||e.message))'
    node -e 'require("https").get("https://example.com",r=>console.log("https.get status",r.statusCode)).on("error",e=>console.log("https.get error",e.code))'

| Node | `NODE_USE_ENV_PROXY=1` | `fetch` | `https.get` |
|---|---|---|---|
| 18.19.1 | set | `EAI_AGAIN` | `EAI_AGAIN` |
| 24.24.0 | set | `200` | `200` |
| 24.24.0 | unset | `EAI_AGAIN` | not run |

`npm install` in 6.2 worked with Node 18 because npm reads the proxy
variables itself, not because of `NODE_USE_ENV_PROXY`. So the variable
helps only the program that uses Node's own `fetch`, `http` or `https` on a
Node that knows the variable; the version it starts with was not looked up
here beyond these two (the Node changelog says 24.0 and a 22 release; not
checked).

### 8.2 Docker

Rows of 6.2: the daemon needs the drop-in; the builds and containers need
`proxies` in the client's `config.json`; a container that ignores the
variables, `--network host`, and a container started with the variables
emptied all fail closed. Docker adds the variables to a container as
environment (`env` shows `HTTP_PROXY`, `HTTPS_PROXY`, `NO_PROXY` and the
lowercase forms), so a program inside it is in the same case as one in the
VM: `curl` works, a program that does not read them does not.

### 8.3 Java, Maven, Gradle

A one-file Java program (`java Get.java`, an `HttpURLConnection` to
`https://example.com`):

| Setting | Result |
|---|---|
| the proxy environment variables only | `java error UnknownHostException` |
| `java -Dhttps.proxyHost=10.99.77.2 -Dhttps.proxyPort=3128 Get.java` | `java status 200` |
| `JAVA_TOOL_OPTIONS="-Dhttp.proxyHost=… -Dhttp.proxyPort=… -Dhttps.proxyHost=… -Dhttps.proxyPort=… -Dhttp.nonProxyHosts=localhost|127.0.0.1"` | `java status 200` |

Maven 3.8.7, `mvn -B -q dependency:get -Dartifact=junit:junit:4.13.2` with an
empty `~/.m2/repository` each time:

| Setting | Result | Time |
|---|---|---|
| the proxy environment variables only | `[ERROR] No plugin found for prefix 'dependency' …` | 15 s |
| `MAVEN_OPTS` with the four `-D…proxy…` properties | exit 0 | 34 s |
| `JAVA_TOOL_OPTIONS` with the same | exit 0 | 29 s |
| `~/.m2/settings.xml` with an `http` and an `https` `<proxy>` | exit 0 | 29 s |

Gradle 9.9.4 (the `current` version of `services.gradle.org` at the time, its
135 MB zip fetched through the proxy in 3 s), a `build.gradle` with
`repositories { mavenCentral() }` and one `implementation 'junit:junit:4.13.2'`,
`gradle --no-daemon -q res` (a task that prints the number of resolved files),
the module cache emptied each time:

| Setting | Result | Time |
|---|---|---|
| the proxy environment variables only | `Could not resolve all files for configuration ':compileClasspath'` … `Could not resolve junit:junit:4.13.2`, exit 1 | 74 s |
| `JAVA_TOOL_OPTIONS` with the four properties | `resolved 2 files`, exit 0 | 35 s |
| `~/.gradle/gradle.properties` with `systemProp.http(s).proxyHost/Port` | `resolved 2 files`, exit 0 | 34 s |

The Gradle wrapper (`gradlew`) downloads its distribution before it runs
anything; it was **not** run (the distribution was fetched with `curl`), so
its proxy path is not measured.

### 8.4 Chrome

Google Chrome 159.0.8154.112 (the `.deb` from `dl.google.com`, 152 MB,
fetched in 4 s and installed in 273 s), run as root:

    google-chrome --headless=new --no-sandbox --disable-gpu --virtual-time-budget=8000 --user-data-dir=<new> --dump-dom https://example.org/

| Setting | Result |
|---|---|
| no variable, no flag | `ERR_NAME_NOT_RESOLVED` |
| `--no-proxy-server` | `ERR_NAME_NOT_RESOLVED` |
| `--proxy-server=http://10.99.77.2:3128` | the page (`Example Domain`) |
| `http_proxy` and `https_proxy` (lowercase) set in the environment, no flag | the page |

The proxy log showed `CONNECT example.org:443` for the last two only. A first
run of the four cases that shared one `--user-data-dir` gave the page for
every case, because Chrome joined the instance already running with that
profile; it was discarded and the table above is from a run with one
profile per case. The uppercase `HTTPS_PROXY` alone was not tried. The
browser tool of an agent (`chrome-devtools-mcp`) was not run: this is Chrome
itself, headless.

### 8.5 What stays closed, and what the 18 December findings said

Re-measured in the VM, with the proxy as `-x`: another HTTP port, another
CONNECT port, an IP literal, a private destination and `ftp://` are refused
(6.3); `git@github.com` over ssh fails at name resolution, and the TCP
connections to ports 80 and 443 of an outside address time out when the
program does not go through the proxy, as does port 22 of the proxy and of
the bridge (6.4; port 22 of an outside address was not tried by itself); UDP and ICMP get no answer (6.4);
`ssh.github.com:443` through a `CONNECT` to the proxy is established (a
`TCP_TUNNEL/200` in the proxy's log; the handshake itself was not completed
here), as the 18 December document found for the real configuration. Cited
from that document, not redone: the `CONNECT` rules and `Safe_ports` of
`squidConfig()`, the HTTP/3 fall-back to TCP (not verified there), the
interception options and the ECH and fronting limits, the name-service log of
the bridge (now stopped by section 5's setting).

### 8.6 What this opens in the design (facts and costs; nothing chosen)

- **The Node setting is conditional on the Node version.** 6.2 names
  `NODE_USE_ENV_PROXY` for Node. On the Node 18 that an Ubuntu `nodejs`
  package gives it does nothing and `fetch` fails with `EAI_AGAIN` (not timed). Paths that exist:
  count on a recent Node and say so; push a loader or `undici` setting per
  project (not tried); or leave a Node that cannot be set to fail closed,
  which is what happens today. The first costs a requirement, the second
  code in the project's tree (not measured), the third a failing test.
- **Java, Maven and Gradle read none of the variables.** Two shapes work for
  all three (8.3): one `JAVA_TOOL_OPTIONS` variable (one place, read by
  every JVM including the Gradle daemon; the JVM prints a line to standard
  error each time it starts, a documented behaviour that was not looked at
  here, and a program that parses that stream is affected), or a file per tool
  (`settings.xml`, `gradle.properties`: three places, each in the user's home,
  and a project's own `settings.xml` or `gradle.properties` is read with it
  and may override it; not tried).
- **Docker needs the client file on top of the daemon's.** Written for a
  rootful Docker here; the product's rootless daemon is a user unit, whose
  drop-in exists (`dockerDropIn`), and the file `~/.docker/config.json` of
  the same user is the one the client reads. A rootless daemon was not run.
- **Chrome has two ways, and the lowercase variables are one.** The design
  names the Chrome option. The lowercase variables, already pushed, were
  enough here; the cost of the option is a flag in every command that starts
  Chrome (the browser tool's own launch line was not looked at).
- **A closed list is long for one project.** The names of 6.2 are thirteen for
  an Express project, Docker, Maven, Gradle and Chrome; a project in
  "closed list" would have to name each (or accept the failure). That is a
  fact for the list's design, not a result of this section.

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
- Question 6: `security.ipv6_filtering=true` (set by the product for a VM)
  made the VM refuse to start on this executor (`br_netfilter` not loaded);
  the test ran without it. Needed: a host where the module is loaded, or the
  same run with `modprobe br_netfilter` first (changes how the host treats
  bridged traffic, so not done here). IPv6 was not tried at all (the bridge
  has none).
- Question 6: the proxy was a stand-in (squid 6.14 with the lines of
  `squidConfig()` and one open-mode line), not `forge-proxy`; the allowlist,
  the relay port and forge's own log were not there. Needed: the same run on a
  host set up by `forge setup`.
- Question 6: the VM's own direct throughput, and the split between the
  proxy and the VM's NIC (section 6.5). Needed: a server reachable on the
  proxy's port 3128 only, and a VM with the open rule.
- Question 6: a rootless Docker, BuildKit/`buildx` builds and Docker CE
  (this VM had Ubuntu's rootful `docker.io` 29.1.3 with the legacy builder).
  Needed: install `docker-ce`, `docker-buildx-plugin` and the rootless extras
  from Docker's repository, then the rows of 6.2.
- Question 8: the Gradle wrapper's download; a Node other than 18.19.1 and
  24.24.0 (which version starts reading `NODE_USE_ENV_PROXY` was not looked
  up); an uppercase-only `HTTPS_PROXY` for Chrome; the browser tool's own
  launch line; the effect of a project's own `settings.xml`,
  `gradle.properties` or `DOCKER_CONFIG` on the settings; `pip`, `go`,
  `cargo` and other package managers (not in the mission's list); the
  "closed list" mode (every run had the open rule).
- IPv6 frames and ICMP between instances (section 7.4): the result is in the
  mission's report, not in this document.
- The instance type of the executor: the VM boot (4 minutes to the agent) and
  the 20-minute package install were slow because of the nested disk; a host
  with a direct disk was not measured.
