# HPixel v0.1 Language Specification

HPixel files use the `.hp` extension and compile to zero-Virtual-DOM JavaScript, scoped CSS, and HTML.

## 1. Imports (HPixel & JS/NPM)

```hp
import Badge from "./Badge.hp"
import { formatDate } from "./utils.js"
import dayjs from "dayjs"
import * as Icons from "lucide"
```

## 2. Components

Each `.hp` file defines one or more components with optional props and defaults:

```hp
component Card(title = "Untitled", accent = "#6366f1") {
  ...
}
```

When building an entry `.hp` file, the component named `App` (or the last component defined in the entry file) is mounted automatically into `#app`.

## 3. Reactivity (`state`, `derived`, `effect`, `fn`)

- `state name = expr` — Declares a fine-grained reactive signal.
- `derived name = expr` — Declares a memoized computed value that auto-tracks any signals read inside `expr`.
- `effect { ... }` — Runs a reactive side-effect whenever its tracked signals change.
- `fn name(a, b) { ... }` — Declares a component helper function.

Inside `derived`, `effect`, `fn`, event handlers, and `view` expressions, signal reads and writes (`count`, `count = 0`, `count += 1`, `count++`) are compiled automatically without `.value` or `.get()` boilerplate.

## 4. Scoped CSS (`style { ... }`)

CSS inside `style { ... }` is automatically scoped to the component using a deterministic `[data-hp-<hash>]` attribute selector. Supports standard rules, pseudo-classes (`:hover`), combinators, and `@media` blocks.

## 5. View DSL (`view { ... }`)

- **Elements with class/id shorthand:** `div.card#main(title = "Hello") { ... }`
- **Text & Interpolation:** `"Hello, {name}! 2x = {count * 2}"`
- **Events:** `on:click = count += 1`, `on:submit = handleSubmit(e)`
- **Two-way bindings:** `bind:value = name`, `bind:checked = enabled`
- **Class & style directives:** `class:active = isSelected`, `style:border-color = accent`
- **Lifecycle hooks:** `onMount { ... }` (runs after DOM mount; may return a cleanup fn) and `onDestroy { ... }`
- **Control flow:**
  ```hp
  if (count > 0) {
    p { "Positive" }
  } else {
    p { "Zero or negative" }
  }

  for (item, idx in items by item.id) {
    li { "{idx + 1}. {item.label}" }
  }
  ```
- **Child components & slots:**
  ```hp
  Card(title = "Panel") {
    p { "Projected into slot" }
  }
  ```
  Inside `Card`, place `slot {}` where child content should render.

## 5.1 Gradual Type Annotations

Optional `: type` annotations and `type` / `interface` definitions are checked at compile time and stripped from emitted JS:

```hp
interface Task {
  id: number
  title: string
}

component Counter(step: number = 1) {
  state count: number = 0
  state tasks: Task[] = [{ id: 1, title: "Ready" }]
  derived label: string = "Count: " + count
  fn add(delta: number): number {
    count += delta
    return count
  }
}
```

## 5.2 Islands & Partial Hydration

Mark interactive components with `island component` and build with `--ssg --islands`:

```hp
island component Counter(step: number = 1) {
  state count: number = 0
  view { button(on:click = count += step) { "{count}" } }
}
```

## 6. Global Stores (`store`)

```hp
store AppStore {
  state user = "Harshit"
  derived greeting = "Hi, " + user
  fn rename(next) { user = next }
}
```

Import a store from another `.hp` file (`import AppStore from "./Store.hp"`) and read/write `AppStore.user` directly across components with automatic signal tracking.

## 7. Client Router (`router`, `route`, `fallback`, `Link`)

```hp
router {
  route "/" { h1 { "Home" } }
  route "/users/:id" (params) { h1 { "User #{params.id}" } }
  fallback { h2 { "404" } }
}
```

Use `Link(to = "/users/42") { "Open Profile" }` or `$navigate("/users/42")` for zero-reload navigation.

## 8. Async Resources & Await (`resource`, `await`)

```hp
resource users = fetch("/api/users").then(r => r.json())
```

```hp
await (users) {
  pending { p { "Loading..." } }
  then (list) { for (u in list) { li { "{u.name}" } } }
  error (err) { p { "Error: {err.message}" } }
}
```

## 9. Element Transitions (`transition:*`)

```hp
div.card(transition:fade = 180) { ... }
div.card(transition:slide = 220) { ... }
```

## 10. Vite Plugin, Source Maps & VS Code Support

- **Source Maps:** `hpixel build` emits `app.js.map` (VLQ v3) and `hpixel dev` serves `/app.js.map`.
- **Vite Plugin:** Import `hpixelPlugin` from `"hpixel/vite"` in `vite.config.ts`.
- **VS Code Extension:** Located in `editors/vscode/` for `.hp` syntax highlighting and snippets.

## 11. Compile-Time Diagnostics (`hpixel check`)

- Duplicate declarations and invalid `bind:` targets (compile errors)
- Unused `state`, `derived`, or `fn` declarations (warnings)
- Accessibility hints: `img` missing `alt`, clickable `div`/`span` without `role`, empty `button` without text or `aria-label`
