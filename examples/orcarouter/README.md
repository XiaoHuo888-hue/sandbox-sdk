# Claude Code on OrcaRouter — Cloudflare Sandbox SDK

Run Claude Code headless on Cloudflare Sandboxes through the
[OrcaRouter](https://www.orcarouter.ai) gateway! This example shows a basic
setup that does the following:

- The worker accepts POST requests that include a repository URL and a task description
- The worker spawns a sandbox, clones the repository and starts Claude Code in headless mode with the provided task
- Claude Code talks to OrcaRouter's Anthropic-compatible `/v1/messages` endpoint, which routes the request to the model that best fits the task
- The Worker will return a response with the output logs from Claude and the diff left on the repo.

[OrcaRouter](https://www.orcarouter.ai) is an OpenAI- and Anthropic-compatible
model gateway with a single API — `https://api.orcarouter.ai/v1`. It also runs
gateway-level, zero-trust security for AI agents on the same endpoint —
screening every prompt/response and governing every tool call on a
default-deny basis, with no application code changes.

## Credential isolation

The OrcaRouter credential never enters the container. The worker subclasses
`Sandbox` with `interceptHttps = true` and registers an `outboundByHost`
handler for `api.orcarouter.ai` that swaps a placeholder header for the real
secret on its way out. Inside the container, claude only sees
`ANTHROPIC_API_KEY=proxy-injected` / `ANTHROPIC_AUTH_TOKEN=proxy-injected` —
enough to make it pick the right auth header, but useless if leaked.

## Network isolation

Internet access is disabled inside the container, bar the OrcaRouter and
GitHub APIs; this allows Claude Code to run headlessly without needing to ask
for permissions.

> [!NOTE]
> The `IS_SANDBOX=1` flag needs to be in the environment to allow `claude` to
> be run as root with the `--permission-mode bypassPermissions` flag.

## How routing works

Claude Code connects to OrcaRouter through `ANTHROPIC_BASE_URL`, so no CLI
configuration is needed — the worker injects:

```bash
ANTHROPIC_API_KEY=proxy-injected
ANTHROPIC_AUTH_TOKEN=proxy-injected
ANTHROPIC_BASE_URL=https://api.orcarouter.ai
ANTHROPIC_DEFAULT_OPUS_MODEL=anthropic/claude-opus-5
ANTHROPIC_DEFAULT_SONNET_MODEL=anthropic/claude-sonnet-5
ANTHROPIC_DEFAULT_HAIKU_MODEL=anthropic/claude-haiku-4.5
```

OrcaRouter routes models by namespaced id (the `anthropic/` prefix), so the
three default model pins above are required — a bare `claude-sonnet-5` would be
rejected by the gateway. You can swap in any model OrcaRouter supports (e.g.
`orcarouter/auto` for automatic routing) via the same env vars.

## Setup

Copy `.dev.vars.example` to `.dev.vars` and fill in:

```
ORCAROUTER_API_KEY=<your-key>   # from https://www.orcarouter.ai, starts with sk-orca-
```

For production, set the secret with:

```bash
wrangler secret put ORCAROUTER_API_KEY
```

## Usage

```bash
curl -X POST http://localhost:8787/ \
  -H 'Content-Type: application/json' \
  -d '{"repo": "https://github.com/owner/repo", "task": "fix the typo in README.md"}'
```

Response:

```json
{
  "logs": "...",
  "diff": "..."
}
```

Happy hacking!
