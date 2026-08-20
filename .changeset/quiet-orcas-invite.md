---
'@cloudflare/sandbox': patch
---

Add an OrcaRouter example that runs Claude Code headless through the [OrcaRouter](https://www.orcarouter.ai) gateway.

Claude Code talks to OrcaRouter's Anthropic-compatible endpoint via `ANTHROPIC_BASE_URL`, and the worker keeps the gateway key out of the sandbox by intercepting outbound traffic. See `examples/orcarouter` to try it.
