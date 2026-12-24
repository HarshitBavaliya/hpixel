/**
 * Minimal zero-dependency fine-grained signal runtime emitted into compiled HPixel apps.
 */
export const HPIXEL_RUNTIME_JS = `// HPixel Fine-Grained Reactive Runtime v0.1
const __observerStack = [];
const __scopeStack = [];
const __injectedStyles = new Set();

export function __injectStyle(id, css) {
  if (typeof document === "undefined" || __injectedStyles.has(id)) return;
  __injectedStyles.add(id);
  const style = document.createElement("style");
  style.setAttribute("data-hp-style", id);
  style.textContent = css;
  document.head.appendChild(style);
}

export function __createScope() {
  const cleanups = [];
  return {
    add(fn) {
      if (typeof fn === "function") cleanups.push(fn);
    },
    dispose() {
      while (cleanups.length > 0) {
        const fn = cleanups.pop();
        try { fn(); } catch (err) { console.error("[HPixel cleanup error]", err); }
      }
    }
  };
}

export function __onCleanup(fn) {
  const scope = __scopeStack[__scopeStack.length - 1];
  if (scope) scope.add(fn);
}

export function __runInScope(scope, fn) {
  __scopeStack.push(scope);
  try {
    return fn();
  } finally {
    __scopeStack.pop();
  }
}

export function $state(initialValue) {
  let value = initialValue;
  const subs = new Set();
  return {
    get() {
      const active = __observerStack[__observerStack.length - 1];
      if (active && !active.disposed) {
        subs.add(active);
        active.deps.add(subs);
      }
      return value;
    },
    set(nextValue) {
      if (Object.is(value, nextValue)) return value;
      value = nextValue;
      const snapshot = Array.from(subs);
      for (const obs of snapshot) {
        if (!obs.disposed) obs.run();
      }
      return value;
    },
    update(fn) {
      return this.set(fn(value));
    },
    peek() {
      return value;
    }
  };
}

export function $effect(fn) {
  let cleanup = null;
  const obs = {
    deps: new Set(),
    disposed: false,
    run() {
      if (obs.disposed) return;
      if (typeof cleanup === "function") {
        try { cleanup(); } catch (err) { console.error("[HPixel effect cleanup error]", err); }
        cleanup = null;
      }
      for (const depSet of obs.deps) depSet.delete(obs);
      obs.deps.clear();
      __observerStack.push(obs);
      try {
        const res = fn();
        if (typeof res === "function") cleanup = res;
      } finally {
        __observerStack.pop();
      }
    }
  };

  obs.run();

  const dispose = () => {
    if (obs.disposed) return;
    obs.disposed = true;
    if (typeof cleanup === "function") {
      try { cleanup(); } catch (err) { console.error("[HPixel effect cleanup error]", err); }
      cleanup = null;
    }
    for (const depSet of obs.deps) depSet.delete(obs);
    obs.deps.clear();
  };

  __onCleanup(dispose);
  return dispose;
}

export function $derived(fn) {
  const sig = $state(undefined);
  let initialized = false;
  $effect(() => {
    const next = fn();
    if (!initialized) {
      initialized = true;
      sig.set(next);
    } else {
      sig.set(next);
    }
  });
  return {
    get() { return sig.get(); },
    peek() { return sig.peek(); }
  };
}

export function __el(tag, scopeAttr, classes, id) {
  const el = document.createElement(tag);
  if (scopeAttr) el.setAttribute(scopeAttr, "");
  if (classes && classes.length > 0) el.className = classes.join(" ");
  if (id) el.id = id;
  return el;
}

export function __text(fn) {
  const node = document.createTextNode("");
  $effect(() => {
    const val = fn();
    node.nodeValue = val == null ? "" : String(val);
  });
  return node;
}

export function __attr(el, name, fn) {
  $effect(() => {
    const val = fn();
    if (val === false || val == null) {
      el.removeAttribute(name);
    } else if (val === true) {
      el.setAttribute(name, "");
    } else {
      el.setAttribute(name, String(val));
    }
  });
}

export function __classToggle(el, className, fn) {
  $effect(() => {
    const active = Boolean(fn());
    if (el.classList && typeof el.classList.toggle === "function") {
      el.classList.toggle(className, active);
    }
  });
}

export function __styleProp(el, propName, fn) {
  $effect(() => {
    const val = fn();
    if (el.style && typeof el.style.setProperty === "function") {
      if (val === false || val == null) {
        el.style.removeProperty(propName);
      } else {
        el.style.setProperty(propName, String(val));
      }
    }
  });
}

export function __on(el, eventName, handler) {
  el.addEventListener(eventName, handler);
  __onCleanup(() => el.removeEventListener(eventName, handler));
}

export function __bindValue(el, sig) {
  $effect(() => {
    const val = sig.get();
    const str = val == null ? "" : String(val);
    if (el.value !== str) el.value = str;
  });
  const onInput = () => sig.set(el.value);
  el.addEventListener("input", onInput);
  __onCleanup(() => el.removeEventListener("input", onInput));
}

export function __bindChecked(el, sig) {
  $effect(() => {
    const val = Boolean(sig.get());
    if (el.checked !== val) el.checked = val;
  });
  const onChange = () => sig.set(Boolean(el.checked));
  el.addEventListener("change", onChange);
  __onCleanup(() => el.removeEventListener("change", onChange));
}

export function __if(parent, branches) {
  const anchor = document.createComment("hp-if");
  parent.appendChild(anchor);
  let activeIndex = -2;
  let currentNodes = [];
  let currentScope = null;

  function clearBranch() {
    if (currentScope) {
      currentScope.dispose();
      currentScope = null;
    }
    for (const n of currentNodes) {
      if (n.parentNode) n.parentNode.removeChild(n);
    }
    currentNodes = [];
  }

  $effect(() => {
    let matched = -1;
    for (let i = 0; i < branches.length; i++) {
      const cond = branches[i].cond;
      if (!cond || cond()) {
        matched = i;
        break;
      }
    }
    if (matched === activeIndex) return;
    clearBranch();
    activeIndex = matched;
    if (matched >= 0) {
      currentScope = __createScope();
      const frag = document.createDocumentFragment();
      __runInScope(currentScope, () => branches[matched].render(frag));
      currentNodes = Array.from(frag.childNodes);
      if (anchor.parentNode) anchor.parentNode.insertBefore(frag, anchor);
    }
  });

  __onCleanup(clearBranch);
}

export function __for(parent, getList, renderItem) {
  const anchor = document.createComment("hp-for");
  parent.appendChild(anchor);
  let activeRecords = [];

  function clearAll() {
    for (const rec of activeRecords) {
      rec.scope.dispose();
      for (const n of rec.nodes) {
        if (n.parentNode) n.parentNode.removeChild(n);
      }
    }
    activeRecords = [];
  }

  $effect(() => {
    const raw = getList();
    const list = Array.isArray(raw) ? raw : raw ? Array.from(raw) : [];
    clearAll();
    const frag = document.createDocumentFragment();
    for (let idx = 0; idx < list.length; idx++) {
      const scope = __createScope();
      const itemFrag = document.createDocumentFragment();
      __runInScope(scope, () => renderItem(itemFrag, list[idx], idx));
      const nodes = Array.from(itemFrag.childNodes);
      frag.appendChild(itemFrag);
      activeRecords.push({ scope, nodes });
    }
    if (anchor.parentNode) anchor.parentNode.insertBefore(frag, anchor);
  });

  __onCleanup(clearAll);
}

export function __forKeyed(parent, getList, getKey, renderItem) {
  const anchor = document.createComment("hp-for-keyed");
  parent.appendChild(anchor);
  let recordsByKey = new Map();
  let orderedRecords = [];

  function clearAll() {
    for (const rec of orderedRecords) {
      rec.scope.dispose();
      for (const n of rec.nodes) {
        if (n.parentNode) n.parentNode.removeChild(n);
      }
    }
    recordsByKey.clear();
    orderedRecords = [];
  }

  $effect(() => {
    const raw = getList();
    const list = Array.isArray(raw) ? raw : raw ? Array.from(raw) : [];
    const nextRecords = [];
    const nextMap = new Map();

    for (let idx = 0; idx < list.length; idx++) {
      const item = list[idx];
      const key = getKey(item, idx);
      let rec = recordsByKey.get(key);
      if (rec) {
        rec.itemSig.set(item);
        rec.idxSig.set(idx);
        recordsByKey.delete(key);
      } else {
        const itemSig = $state(item);
        const idxSig = $state(idx);
        const scope = __createScope();
        const itemFrag = document.createDocumentFragment();
        __runInScope(scope, () => renderItem(itemFrag, itemSig, idxSig));
        const nodes = Array.from(itemFrag.childNodes);
        rec = { key, itemSig, idxSig, scope, nodes };
      }
      nextMap.set(key, rec);
      nextRecords.push(rec);
    }

    // Dispose removed items
    for (const oldRec of recordsByKey.values()) {
      oldRec.scope.dispose();
      for (const n of oldRec.nodes) {
        if (n.parentNode) n.parentNode.removeChild(n);
      }
    }

    // Reorder / insert surviving and new nodes right before anchor
    const container = anchor.parentNode;
    if (container) {
      let cursor = anchor;
      for (let i = nextRecords.length - 1; i >= 0; i--) {
        const rec = nextRecords[i];
        for (let j = rec.nodes.length - 1; j >= 0; j--) {
          const node = rec.nodes[j];
          container.insertBefore(node, cursor);
          cursor = node;
        }
      }
    }

    recordsByKey = nextMap;
    orderedRecords = nextRecords;
  });

  __onCleanup(clearAll);
}

export function $mount(componentFn, target, props = {}) {
  const container = typeof target === "string" ? document.querySelector(target) : target;
  if (!container) throw new Error("HPixel mount target not found: " + target);
  container.innerHTML = "";
  const rootScope = __createScope();
  __runInScope(rootScope, () => componentFn(container, props, null));
  return () => {
    rootScope.dispose();
    container.innerHTML = "";
  };
}

export function $hydrateIslands(registry = {}) {
  if (typeof document === "undefined" || typeof document.querySelectorAll !== "function") return [];
  const hosts = document.querySelectorAll("[data-hp-island]");
  const cleanups = [];
  for (const host of hosts) {
    const name = host.getAttribute("data-hp-island");
    const comp = name ? registry[name] : null;
    if (typeof comp !== "function") continue;
    let props = {};
    const rawProps = host.getAttribute("data-hp-props");
    if (rawProps) {
      try { props = JSON.parse(rawProps); } catch {}
    }
    cleanups.push($mount(comp, host, props));
  }
  return cleanups;
}

// --- Async Resources & Await ---
export function $resource(fetcher) {
  const status = $state("pending");
  const data = $state(undefined);
  const error = $state(null);
  let runId = 0;

  async function load() {
    const id = ++runId;
    status.set("pending");
    error.set(null);
    try {
      const res = typeof fetcher === "function" ? await fetcher() : await fetcher;
      if (id !== runId) return;
      data.set(res);
      status.set("ready");
    } catch (err) {
      if (id !== runId) return;
      error.set(err);
      status.set("error");
    }
  }

  load();

  return {
    get status() { return status.get(); },
    get loading() { return status.get() === "pending"; },
    get data() { return data.get(); },
    get error() { return error.get(); },
    refetch: load
  };
}

export function __await(parent, getRes, handlers) {
  const anchor = document.createComment("hp-await");
  parent.appendChild(anchor);
  let currentStatus = null;
  let currentNodes = [];
  let currentScope = null;

  function clear() {
    if (currentScope) { currentScope.dispose(); currentScope = null; }
    for (const n of currentNodes) {
      if (n.parentNode) n.parentNode.removeChild(n);
    }
    currentNodes = [];
  }

  $effect(() => {
    const res = getRes();
    let st = "pending";
    let val = undefined;
    let err = null;
    if (res && typeof res === "object" && "status" in res) {
      st = res.status;
      val = res.data;
      err = res.error;
    } else if (res && typeof res.then === "function") {
      // Raw Promise passed directly to await(...)
      st = "pending";
    } else {
      st = "ready";
      val = res;
    }

    if (st === currentStatus && st === "pending") return;
    clear();
    currentStatus = st;
    currentScope = __createScope();
    const frag = document.createDocumentFragment();
    __runInScope(currentScope, () => {
      if (st === "pending" && handlers.pending) handlers.pending(frag);
      else if (st === "ready" && handlers.then) handlers.then(frag, val);
      else if (st === "error" && handlers.error) handlers.error(frag, err);
    });
    currentNodes = Array.from(frag.childNodes);
    if (anchor.parentNode) anchor.parentNode.insertBefore(frag, anchor);
  });

  __onCleanup(clear);
}

// --- Client-Side Router & Link ---
const __routePath = $state(
  typeof window !== "undefined" && window.location ? window.location.pathname : "/"
);

if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  window.addEventListener("popstate", () => {
    __routePath.set(window.location ? window.location.pathname : "/");
  });
}

export const $route = {
  get path() { return __routePath.get(); }
};

export function $navigate(to) {
  const target = to || "/";
  if (typeof window !== "undefined" && window.history && typeof window.history.pushState === "function") {
    window.history.pushState({}, "", target);
  }
  __routePath.set(target);
}

function __matchRoute(pattern, actualPath) {
  if (pattern === null) return {};
  const cleanPattern = pattern.replace(/\\/+$/, "") || "/";
  const cleanActual = (actualPath.split("?")[0] || "/").replace(/\\/+$/, "") || "/";
  if (cleanPattern === cleanActual) return {};
  const pSegs = cleanPattern.split("/").filter(Boolean);
  const aSegs = cleanActual.split("/").filter(Boolean);
  if (pSegs.length !== aSegs.length) return null;
  const params = {};
  for (let i = 0; i < pSegs.length; i++) {
    const p = pSegs[i];
    const a = aSegs[i];
    if (p.startsWith(":")) {
      params[p.slice(1)] = decodeURIComponent(a);
    } else if (p !== a) {
      return null;
    }
  }
  return params;
}

export function __router(parent, routes) {
  const anchor = document.createComment("hp-router");
  parent.appendChild(anchor);
  let activeKey = null;
  let currentNodes = [];
  let currentScope = null;

  function clear() {
    if (currentScope) { currentScope.dispose(); currentScope = null; }
    for (const n of currentNodes) {
      if (n.parentNode) n.parentNode.removeChild(n);
    }
    currentNodes = [];
  }

  $effect(() => {
    const curPath = __routePath.get();
    let matchedRoute = null;
    let matchedParams = {};
    let matchedIdx = -1;

    for (let i = 0; i < routes.length; i++) {
      const r = routes[i];
      if (r.path === null) {
        if (matchedIdx === -1) {
          matchedIdx = i;
          matchedRoute = r;
        }
        continue;
      }
      const m = __matchRoute(r.path, curPath);
      if (m !== null) {
        matchedIdx = i;
        matchedRoute = r;
        matchedParams = m;
        break;
      }
    }

    const nextKey = matchedIdx + "::" + curPath;
    if (nextKey === activeKey) return;
    clear();
    activeKey = nextKey;
    if (matchedRoute) {
      currentScope = __createScope();
      const frag = document.createDocumentFragment();
      __runInScope(currentScope, () => matchedRoute.render(frag, matchedParams));
      currentNodes = Array.from(frag.childNodes);
      if (anchor.parentNode) anchor.parentNode.insertBefore(frag, anchor);
    }
  });

  __onCleanup(clear);
}

export function Link(__parent, __props = {}, __slots = null) {
  const el = __el("a", null, [], null);
  __attr(el, "href", () => (__props.to ?? "/"));
  __attr(el, "class", () => __props.class ?? null);
  __on(el, "click", (e) => {
    if (e && typeof e.preventDefault === "function") e.preventDefault();
    $navigate(__props.to ?? "/");
  });
  if (typeof __slots === "function") __slots(el);
  __parent.appendChild(el);
}

// --- Element Transitions ---
export function __transition(el, kind = "fade", duration = 180) {
  if (typeof el.animate !== "function") return;
  const keyframes =
    kind === "slide"
      ? [
          { opacity: 0, transform: "translateY(8px)" },
          { opacity: 1, transform: "translateY(0)" },
        ]
      : [{ opacity: 0 }, { opacity: 1 }];
  el.animate(keyframes, { duration: Number(duration) || 180, easing: "ease-out" });
}
`;
//# sourceMappingURL=runtime.js.map