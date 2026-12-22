# Contributing

Bug reports, ideas and pull requests are welcome.

1. Read [AGENTS.md](AGENTS.md). It holds the six promises every change keeps, where things are, and how to work. It is written for
   people and coding agents alike. For anything on screen, read [docs/DESIGN.md](docs/DESIGN.md) too.
2. Set up, with [uv](https://docs.astral.sh/uv/) and Node.js 22.22.2 or newer:

   ```bash
   uv sync
   (cd web && npm ci && npm run build)
   SOONFEED_HOME=/tmp/soonfeed-dev uv run soonfeed demo
   SOONFEED_HOME=/tmp/soonfeed-dev uv run soonfeed serve
   ```

   For live reload, run `npm run dev` in `web/` beside the server.
3. Write the failing test first. Before you open a pull request, these must pass:

   ```bash
   uv run pytest -q
   uv run ruff check .
   (cd web && npx tsc --noEmit && npx vitest run)
   ```

Tests never use the network, a real AI or your real projects. Never put real people, companies or products in examples: use Acorn,
Alex and example.com. To check your files for names of your own, put them in a file outside the repository, one per line, and set
`SOONFEED_PRIVATE_WORDS` to its path before you run the tests.

## Security

Soonfeed listens only on your own computer. If you find a way around that, or any leak of keys or files, please report it privately
with GitHub's "Report a vulnerability" button, not in a public issue.
