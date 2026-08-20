import { Sandbox as BaseSandbox, getSandbox } from '@cloudflare/sandbox';

export { ContainerProxy } from '@cloudflare/sandbox';

export class Sandbox extends BaseSandbox<Env> {
  interceptHttps = true;
  // Block general internet access; only allow what we explicitly need.
  // `github.com` for `git clone`, `api.orcarouter.ai` for the intercepted
  // OrcaRouter traffic (allowedHosts gates outboundByHost when internet is off).
  enableInternet = false;
  allowedHosts = ['github.com', 'api.orcarouter.ai'];
}

Sandbox.outboundByHost = {
  // OrcaRouter exposes an Anthropic-compatible Messages endpoint, so Claude
  // Code can talk to it through ANTHROPIC_BASE_URL. The worker intercepts the
  // container's outbound requests and swaps in the real gateway key on the
  // way out; the container never sees the credential.
  'api.orcarouter.ai': async (request: Request, env: Env) => {
    const url = new URL(request.url);
    const headers = new Headers(request.headers);

    // Claude Code authenticates with the Anthropic Messages API using either
    // x-api-key (ANTHROPIC_API_KEY) or Authorization: Bearer
    // (ANTHROPIC_AUTH_TOKEN); mirror the same choice the container made.
    if (headers.has('x-api-key')) {
      headers.set('x-api-key', env.ORCAROUTER_API_KEY);
    } else {
      headers.set('Authorization', `Bearer ${env.ORCAROUTER_API_KEY}`);
    }

    return fetch(`https://api.orcarouter.ai${url.pathname}${url.search}`, {
      method: request.method,
      headers,
      body: request.body
    });
  }
};

interface CmdOutput {
  success: boolean;
  stdout: string;
  stderr: string;
}
// helper to read the outputs from `.exec` results
const getOutput = (res: CmdOutput) => (res.success ? res.stdout : res.stderr);

// Wrap a string as a single-quoted POSIX shell argument so user input
// can't break out of the command line.
const shellQuote = (s: string) => `'${s.replaceAll("'", "'\\''")}'`;

const EXTRA_SYSTEM =
  'You are an automatic feature-implementer/bug-fixer.' +
  'You apply all necessary changes to achieve the user request. You must ensure you DO NOT commit the changes, ' +
  'so the pipeline can read the local `git diff` and apply the change upstream.';

// Point Claude Code at OrcaRouter's Anthropic-compatible endpoint. The base
// URL omits /v1 because the client appends /v1/messages itself.
const ORCAROUTER_BASE_URL = 'https://api.orcarouter.ai';

// OrcaRouter routes by namespaced model id; bare Claude names are rejected.
// Pin all three tiers so Claude Code picks a valid model out of the box.
const ORCAROUTER_DEFAULT_MODELS = {
  ANTHROPIC_DEFAULT_OPUS_MODEL: 'anthropic/claude-opus-5',
  ANTHROPIC_DEFAULT_SONNET_MODEL: 'anthropic/claude-sonnet-5',
  ANTHROPIC_DEFAULT_HAIKU_MODEL: 'anthropic/claude-haiku-4.5'
};

// Pick the placeholder env var based on which secret is configured on the
// worker. The value is a sentinel -- the real secret is injected by the
// outbound handler above and never enters the container.
function placeholderAuthVars(env: Env): Record<string, string> {
  if (!env.ORCAROUTER_API_KEY)
    throw new Error('No OrcaRouter credential configured (set ORCAROUTER_API_KEY)');
  return {
    ANTHROPIC_API_KEY: 'proxy-injected',
    ANTHROPIC_AUTH_TOKEN: 'proxy-injected',
    ANTHROPIC_BASE_URL: ORCAROUTER_BASE_URL,
    ...ORCAROUTER_DEFAULT_MODELS
  };
}

async function runTask(request: Request, env: Env): Promise<Response> {
  try {
    const { repo, task } = await request.json<{
      repo?: string;
      task?: string;
    }>();
    if (!repo || !task) return new Response('invalid body', { status: 400 });

    // get the repo name
    const name = repo.split('/').pop() ?? 'tmp';

    // derive a stable sandbox id from the repo name (sha-256, first 8 hex chars)
    const digest = await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(repo)
    );
    const sandboxId = Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('')
      .slice(0, 8);

    // open sandbox
    const sandbox = getSandbox(env.Sandbox, sandboxId);

    // git clone repo
    await sandbox.gitCheckout(repo, { targetDir: name });
    await sandbox.exec(`cd ${shellQuote(name)}`);

    // Kick off CC with our query.
    const cmd = `claude --print --permission-mode bypassPermissions --append-system-prompt ${shellQuote(EXTRA_SYSTEM)} ${shellQuote(task)}`;

    const logs = getOutput(
      await sandbox.exec(cmd, {
        env: { IS_SANDBOX: '1', ...placeholderAuthVars(env) }
      })
    );
    const diff = getOutput(await sandbox.exec('git diff'));

    return Response.json({ logs, diff });
  } catch {
    return new Response('invalid body', { status: 400 });
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method !== 'POST')
      return new Response('method not allowed', { status: 405 });

    const { pathname } = new URL(request.url);
    if (pathname !== '/') return new Response('not found');

    return runTask(request, env);
  }
};
