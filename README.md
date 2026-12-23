# HPixel (`.hp`)

**HPixel** is a fine-grained reactive frontend programming language with clean brace syntax (`{ ... }`), zero Virtual DOM overhead, built-in scoped CSS, compile-time diagnostics, and optional **GujaratiLang** fullstack integration.

## Quick Start

```powershell
# Install dev dependencies & build the compiler
pnpm install
pnpm run build

# Run tests
pnpm test

# Check diagnostics on the example app
node dist/cli.js check examples/counter-app/App.hp
node dist/cli.js check examples/showcase-app/App.hp

# Build to dist/ (HTML + JS + SourceMap + scoped CSS + optional GujaratiLang bridge)
node dist/cli.js build examples/showcase-app/App.hp --out examples/showcase-app/dist --gj

# Build HPixel's own docs site with Static Site Generation + GujaratiLang live RPC bridge
node dist/cli.js build site/App.hp --out site/dist --ssg --gj

# Format .hp files
node dist/cli.js fmt . --check

# Launch the 100% browser-compiled interactive playground
node dist/cli.js playground --port 4173

# Start live-reload dev server
node dist/cli.js dev site/App.hp --port 3000

# Create a new project from a template (counter | router | fullstack-gj)
node dist/cli.js create my-app --template router
```

## Features

- **Fine-grained signals** (`state`, `derived`, `effect`, `fn`) with zero Virtual DOM
- **Global reactive stores** (`store AppStore { ... }`) shareable across `.hp` files
- **Built-in client router** (`router { route "/users/:id" (params) { ... } fallback { ... } }` + `Link`)
- **Async resources & await blocks** (`resource` + `await (...) { pending ... then ... error ... }`)
- **Scoped CSS & transitions** (`style { ... }` + `transition:fade` / `transition:slide`)
- **Vite plugin & VLQ Source Maps** (`hpixel/vite` + `app.js.map`)
- **VS Code extension** in [editors/vscode](editors/vscode)
- **GujaratiLang bridge** (`--gj` emits `server.gj` verified with `gujarati.exe`)

## Example (`.hp`)

```hp
import Badge from "./Badge.hp"

component App(title = "HPixel Counter") {
  state count = 0
  derived doubled = count * 2

  style {
    .card { padding: 20px; border-radius: 12px; background: #0f172a; color: #f8fafc; }
    .btn { padding: 8px 14px; border-radius: 8px; background: #6366f1; color: white; border: none; }
  }

  view {
    div.card {
      h1 { "{title}" }
      p { "Count: {count} (2x = {doubled})" }
      button.btn(on:click = count += 1) { "Increment" }
      if (count >= 5) {
        Badge(label = "Milestone!")
      }
    }
  }
}
```

## Documentation

- [Language Specification](docs/SPEC.md)
