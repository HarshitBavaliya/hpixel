import { analyzeProgram } from "./analyzer.js";
import { hashComponentScope, scopeCss } from "./css-scoper.js";
import { parse, parseInterpolatedText } from "./parser.js";
import { HPIXEL_RUNTIME_JS } from "./runtime.js";
import { rewriteJsCode } from "./signal-rewriter.js";
import { SourceMapBuilder } from "./sourcemap.js";
export function compileSingleModule(source, filePath, options) {
    const baseName = filePath.split(/[\\/]/).pop() ?? filePath;
    const program = parse(source, filePath);
    const diagnostics = analyzeProgram(program);
    const lines = [];
    lines.push({
        text: `import { __injectStyle, __createScope, __onCleanup, __runInScope, $state, $derived, $effect, $resource, __el, __text, __attr, __classToggle, __styleProp, __on, __bindValue, __bindChecked, __if, __for, __forKeyed, __await, __router, __transition, $route, $navigate, Link, $mount, $hydrateIslands } from ${JSON.stringify(options.runtimeImport)};`,
    });
    for (const imp of program.imports) {
        lines.push({
            text: formatEsImport(imp),
            span: imp.span,
        });
    }
    const allCss = [];
    const exportedNames = [];
    const islandNames = new Set(program.components.filter((c) => c.isIsland).map((c) => c.name));
    for (const store of program.stores) {
        emitStore(store, lines);
        exportedNames.push(store.name);
    }
    for (const comp of program.components) {
        const compiled = emitComponent(comp, filePath, lines, islandNames);
        if (compiled.scopedCss) {
            allCss.push(`/* ${comp.name} (${compiled.scopeId}) */\n${compiled.scopedCss}`);
        }
        exportedNames.push(comp.name);
    }
    if (exportedNames.length > 0) {
        lines.push({ text: `export { ${exportedNames.join(", ")} };` });
    }
    const defaultTarget = program.components.find((c) => c.name === "App") ??
        program.components[program.components.length - 1] ??
        program.stores[0];
    if (defaultTarget) {
        lines.push({ text: `export default ${defaultTarget.name};` });
    }
    if (options.hmr) {
        lines.push({ text: `if (import.meta.hot) { import.meta.hot.accept(); }` });
    }
    const sm = new SourceMapBuilder();
    sm.addSource(baseName, source);
    const js = buildJsAndSourceMap(lines, sm, new Map([[filePath, baseName]]));
    return {
        js,
        css: allCss.join("\n\n"),
        sourceMap: sm.toJSON(baseName + ".js"),
        diagnostics,
    };
}
export function compileLoadedModules(modules, entryFile, options = {}) {
    const diagnostics = [];
    for (const mod of modules) {
        diagnostics.push(...analyzeProgram(mod.program));
    }
    const errors = diagnostics.filter((d) => d.severity === "error");
    if (errors.length > 0) {
        const formatted = errors
            .map((e) => `${e.file}:${e.line}:${e.col} [${e.code}] ${e.message}`)
            .join("\n");
        throw new Error(`Compilation failed with ${errors.length} error(s):\n${formatted}`);
    }
    const entryMod = modules[modules.length - 1];
    if (entryMod.program.components.length === 0) {
        throw new Error(`Entry file '${entryFile}' does not define any components.`);
    }
    const appComp = entryMod.program.components.find((c) => c.name === "App") ??
        entryMod.program.components[entryMod.program.components.length - 1];
    const lines = [];
    const externalJsImports = [];
    for (const mod of modules) {
        for (const imp of mod.program.imports) {
            if (imp.kind === "js") {
                externalJsImports.push({ fromFile: mod.file, source: imp.source });
                lines.push({ text: formatEsImport(imp), span: imp.span });
            }
        }
    }
    for (const rtLine of HPIXEL_RUNTIME_JS.trim().split("\n")) {
        lines.push({ text: rtLine });
    }
    lines.push({ text: "" });
    lines.push({ text: "// --- Compiled HPixel Stores & Components ---" });
    const allCssChunks = [];
    const exportedNames = [];
    const islandNames = new Set();
    for (const mod of modules) {
        for (const comp of mod.program.components) {
            if (comp.isIsland)
                islandNames.add(comp.name);
        }
    }
    const sm = new SourceMapBuilder();
    const sourceNameMap = new Map();
    for (const mod of modules) {
        sourceNameMap.set(mod.file, mod.relName);
        sm.addSource(mod.relName, mod.source);
        for (const store of mod.program.stores) {
            emitStore(store, lines);
            exportedNames.push(store.name);
        }
        for (const comp of mod.program.components) {
            const compiled = emitComponent(comp, mod.file, lines, islandNames);
            if (compiled.scopedCss) {
                allCssChunks.push(`/* ${comp.name} (${compiled.scopeId}) */\n${compiled.scopedCss}`);
            }
            exportedNames.push(comp.name);
        }
    }
    const uniqueExports = Array.from(new Set(exportedNames));
    const islandList = Array.from(islandNames);
    const ssgLines = [
        ...lines,
        { text: "" },
        { text: `export { ${uniqueExports.join(", ")} };` },
        { text: `if (typeof document !== "undefined") {` },
        { text: `  const target = document.getElementById("app");` },
        { text: `  if (target) $mount(${appComp.name}, target);` },
        { text: `}` },
    ];
    lines.push({ text: "" });
    lines.push({ text: `export { ${uniqueExports.join(", ")} };` });
    if (options.islands && islandList.length > 0) {
        lines.push({ text: `if (typeof document !== "undefined") {` });
        lines.push({ text: `  $hydrateIslands({ ${islandList.join(", ")} });` });
        lines.push({ text: `}` });
    }
    else {
        lines.push({ text: `if (typeof document !== "undefined") {` });
        lines.push({ text: `  const target = document.getElementById("app");` });
        lines.push({ text: `  if (target) $mount(${appComp.name}, target);` });
        lines.push({ text: `}` });
    }
    lines.push({ text: `//# sourceMappingURL=app.js.map` });
    const js = buildJsAndSourceMap(lines, sm, sourceNameMap);
    const ssgJs = ssgLines.map((l) => l.text).join("\n") + "\n";
    const combinedCss = allCssChunks.join("\n\n");
    const pageTitle = options.title ?? `${appComp.name} — HPixel App`;
    const html = generateHtmlShell(pageTitle);
    return {
        entryFile,
        entryComponent: appComp.name,
        js,
        ssgJs,
        sourceMap: sm.toJSON("app.js"),
        css: combinedCss,
        html,
        externalJsImports,
        islandComponents: islandList,
        diagnostics,
    };
}
function formatEsImport(imp) {
    if (imp.namespaceName) {
        return `import * as ${imp.namespaceName} from ${JSON.stringify(imp.source)};`;
    }
    const namedStr = imp.named.length > 0
        ? `{ ${imp.named.map((n) => (n.imported === n.local ? n.imported : `${n.imported} as ${n.local}`)).join(", ")} }`
        : "";
    if (imp.defaultName && namedStr) {
        return `import ${imp.defaultName}, ${namedStr} from ${JSON.stringify(imp.source)};`;
    }
    if (imp.defaultName) {
        return `import ${imp.defaultName} from ${JSON.stringify(imp.source)};`;
    }
    if (namedStr) {
        return `import ${namedStr} from ${JSON.stringify(imp.source)};`;
    }
    return `import ${JSON.stringify(imp.source)};`;
}
function buildJsAndSourceMap(lines, sm, sourceNameMap) {
    const outLines = [];
    for (let genLine = 0; genLine < lines.length; genLine++) {
        const entry = lines[genLine];
        outLines.push(entry.text);
        if (entry.span) {
            const srcName = sourceNameMap.get(entry.span.file);
            if (srcName) {
                sm.addMapping({
                    generatedLine: genLine,
                    generatedColumn: entry.text.search(/\S|$/),
                    sourceFile: srcName,
                    sourceLine: Math.max(0, entry.span.line - 1),
                    sourceColumn: Math.max(0, entry.span.col - 1),
                });
            }
        }
    }
    return outLines.join("\n") + "\n";
}
function emitStore(store, out) {
    const states = new Set(store.states.map((s) => s.name));
    const deriveds = new Set(store.deriveds.map((d) => d.name));
    const baseCtx = {
        states,
        deriveds,
        props: new Set(),
        shadowed: new Set(),
    };
    out.push({ text: `const ${store.name} = (() => {`, span: store.span });
    for (const s of store.states) {
        const init = rewriteJsCode(s.initExpr, baseCtx);
        out.push({ text: `  const ${s.name} = $state(${init});`, span: s.span });
    }
    for (const d of store.deriveds) {
        const expr = rewriteJsCode(d.expr, baseCtx);
        out.push({ text: `  const ${d.name} = $derived(() => (${expr}));`, span: d.span });
    }
    for (const r of store.resources) {
        const fetcher = wrapResourceFetcher(r.fetcherExpr, baseCtx);
        out.push({ text: `  const ${r.name} = $resource(${fetcher});`, span: r.span });
    }
    for (const fn of store.functions) {
        const fnCtx = {
            ...baseCtx,
            shadowed: new Set(fn.params),
        };
        const body = rewriteJsCode(fn.bodyCode, fnCtx);
        out.push({ text: `  function ${fn.name}(${fn.params.join(", ")}) {${body}}`, span: fn.span });
    }
    const members = [];
    for (const s of store.states) {
        members.push(`get ${s.name}() { return ${s.name}.get(); }`);
        members.push(`set ${s.name}(v) { ${s.name}.set(v); }`);
    }
    for (const d of store.deriveds) {
        members.push(`get ${d.name}() { return ${d.name}.get(); }`);
    }
    for (const r of store.resources) {
        members.push(`${r.name}`);
    }
    for (const fn of store.functions) {
        members.push(`${fn.name}`);
    }
    const signalList = store.states.map((s) => s.name).join(", ");
    members.push(`$signals: { ${signalList} }`);
    out.push({ text: `  return { ${members.join(", ")} };` });
    out.push({ text: `})();` });
}
function emitComponent(comp, file, out, islandNames = new Set()) {
    const scopeId = hashComponentScope(file, comp.name);
    const hasStyles = comp.styles.length > 0;
    const scopedCss = hasStyles
        ? comp.styles.map((s) => scopeCss(s.rawCss, scopeId)).join("\n")
        : "";
    const scopeAttr = hasStyles ? `data-${scopeId}` : null;
    const states = new Set(comp.states.map((s) => s.name));
    const deriveds = new Set(comp.deriveds.map((d) => d.name));
    const props = new Set(comp.props.map((p) => p.name));
    const fnNames = new Set(comp.functions.map((f) => f.name));
    const baseCtx = {
        states,
        deriveds,
        props,
        shadowed: new Set(),
    };
    out.push({ text: `function ${comp.name}(__parent, __props = {}, __slots = null) {`, span: comp.span });
    if (scopedCss) {
        out.push({ text: `  __injectStyle(${JSON.stringify(scopeId)}, ${JSON.stringify(scopedCss)});` });
    }
    for (const p of comp.props) {
        const def = p.defaultExpr !== null ? rewriteJsCode(p.defaultExpr, baseCtx) : "undefined";
        out.push({
            text: `  const __prop_${p.name} = () => (__props.${p.name} !== undefined ? __props.${p.name} : ${def});`,
            span: p.span,
        });
    }
    for (const s of comp.states) {
        const init = rewriteJsCode(s.initExpr, baseCtx);
        out.push({ text: `  const ${s.name} = $state(${init});`, span: s.span });
    }
    for (const d of comp.deriveds) {
        const expr = rewriteJsCode(d.expr, baseCtx);
        out.push({ text: `  const ${d.name} = $derived(() => (${expr}));`, span: d.span });
    }
    for (const r of comp.resources) {
        const fetcher = wrapResourceFetcher(r.fetcherExpr, baseCtx);
        out.push({ text: `  const ${r.name} = $resource(${fetcher});`, span: r.span });
    }
    for (const fn of comp.functions) {
        const fnCtx = {
            ...baseCtx,
            shadowed: new Set([...baseCtx.shadowed, ...fn.params]),
        };
        const body = rewriteJsCode(fn.bodyCode, fnCtx);
        out.push({ text: `  function ${fn.name}(${fn.params.join(", ")}) {${body}}`, span: fn.span });
    }
    for (const eff of comp.effects) {
        const body = rewriteJsCode(eff.bodyCode, baseCtx);
        out.push({ text: `  $effect(() => {${body}});`, span: eff.span });
    }
    for (const lc of comp.lifecycles) {
        if (lc.kind === "destroy") {
            const body = rewriteJsCode(lc.bodyCode, baseCtx);
            out.push({ text: `  __onCleanup(() => {${body}});`, span: lc.span });
        }
    }
    let idCounter = 0;
    const nextVar = (prefix) => `__${prefix}_${++idCounter}`;
    function emitViewNodes(nodes, parentVar, ctx, indent, target) {
        for (const node of nodes) {
            if (node.kind === "text") {
                emitTextNode(node, parentVar, ctx, indent, target);
            }
            else if (node.kind === "element") {
                emitElementNode(node, parentVar, ctx, indent, target);
            }
            else if (node.kind === "if") {
                emitIfNode(node, parentVar, ctx, indent, target);
            }
            else if (node.kind === "for") {
                emitForNode(node, parentVar, ctx, indent, target);
            }
            else if (node.kind === "router") {
                emitRouterNode(node, parentVar, ctx, indent, target);
            }
            else if (node.kind === "await") {
                emitAwaitNode(node, parentVar, ctx, indent, target);
            }
            else if (node.kind === "slot") {
                target.push({
                    text: `${indent}if (typeof __slots === "function") __slots(${parentVar});`,
                    span: node.span,
                });
            }
        }
    }
    function emitTextNode(node, parentVar, ctx, indent, target) {
        const hasExpr = node.parts.some((p) => p.kind === "expr");
        if (!hasExpr) {
            const literal = node.parts.map((p) => (p.kind === "literal" ? p.value : "")).join("");
            target.push({
                text: `${indent}${parentVar}.appendChild(document.createTextNode(${JSON.stringify(literal)}));`,
                span: node.span,
            });
            return;
        }
        const templateChunks = node.parts.map((p) => {
            if (p.kind === "literal")
                return escapeTemplateLiteral(p.value);
            const rewritten = rewriteJsCode(p.expr, ctx);
            return `\${(${rewritten}) ?? ""}`;
        });
        target.push({
            text: `${indent}${parentVar}.appendChild(__text(() => \`${templateChunks.join("")}\`));`,
            span: node.span,
        });
    }
    function emitElementNode(node, parentVar, ctx, indent, target) {
        if (node.isComponent) {
            const propEntries = [];
            const staticPropEntries = [];
            const hasClassAttr = node.attrs.some((a) => a.kind === "attr" && a.name === "class");
            if (node.classes.length > 0 && !hasClassAttr) {
                propEntries.push(`class: ${JSON.stringify(node.classes.join(" "))}`);
                staticPropEntries.push(`class: ${JSON.stringify(node.classes.join(" "))}`);
            }
            for (const attr of node.attrs) {
                if (attr.kind === "attr") {
                    if (attr.name === "class" && node.classes.length > 0 && attr.valueExpr) {
                        const dynamicClass = compileValueExpr(attr.valueExpr, ctx);
                        propEntries.push(`get class() { return [${JSON.stringify(node.classes.join(" "))}, (${dynamicClass})].filter(Boolean).join(" "); }`);
                        continue;
                    }
                    const val = attr.valueExpr ? compileValueExpr(attr.valueExpr, ctx) : "true";
                    propEntries.push(`get ${attr.name}() { return (${val}); }`);
                    staticPropEntries.push(`${attr.name}: (${val})`);
                }
                else if (attr.kind === "event") {
                    const handler = buildEventHandler(attr.valueExpr ?? "() => {}", ctx, fnNames);
                    propEntries.push(`${JSON.stringify("on:" + attr.name)}: ${handler}`);
                }
            }
            let mountTarget = parentVar;
            if (islandNames.has(node.tag)) {
                const hostVar = nextVar("island");
                target.push({
                    text: `${indent}const ${hostVar} = __el("div", null, [], null);`,
                    span: node.span,
                });
                target.push({ text: `${indent}${hostVar}.setAttribute("data-hp-island", ${JSON.stringify(node.tag)});` });
                if (staticPropEntries.length > 0) {
                    target.push({
                        text: `${indent}${hostVar}.setAttribute("data-hp-props", JSON.stringify({ ${staticPropEntries.join(", ")} }));`,
                    });
                }
                mountTarget = hostVar;
            }
            if (node.children.length > 0) {
                const slotParent = nextVar("slot");
                const slotLines = [];
                emitViewNodes(node.children, slotParent, ctx, `${indent}  `, slotLines);
                target.push({
                    text: `${indent}${node.tag}(${mountTarget}, { ${propEntries.join(", ")} }, (${slotParent}) => {`,
                    span: node.span,
                });
                target.push(...slotLines);
                target.push({ text: `${indent}});` });
            }
            else {
                target.push({
                    text: `${indent}${node.tag}(${mountTarget}, { ${propEntries.join(", ")} }, null);`,
                    span: node.span,
                });
            }
            if (islandNames.has(node.tag)) {
                target.push({ text: `${indent}${parentVar}.appendChild(${mountTarget});` });
            }
            return;
        }
        const elVar = nextVar("el");
        target.push({
            text: `${indent}const ${elVar} = __el(${JSON.stringify(node.tag)}, ${JSON.stringify(scopeAttr)}, ${JSON.stringify(node.classes)}, ${JSON.stringify(node.id)});`,
            span: node.span,
        });
        for (const attr of node.attrs) {
            if (attr.kind === "attr") {
                if (attr.name === "class" && node.classes.length > 0 && attr.valueExpr) {
                    const dynamicClass = compileValueExpr(attr.valueExpr, ctx);
                    const staticPrefix = node.classes.join(" ");
                    target.push({
                        text: `${indent}__attr(${elVar}, "class", () => [${JSON.stringify(staticPrefix)}, (${dynamicClass})].filter(Boolean).join(" "));`,
                        span: attr.span,
                    });
                    continue;
                }
                if (attr.valueExpr === null) {
                    target.push({
                        text: `${indent}${elVar}.setAttribute(${JSON.stringify(attr.name)}, "");`,
                        span: attr.span,
                    });
                }
                else if (isPureLiteral(attr.valueExpr)) {
                    target.push({
                        text: `${indent}${elVar}.setAttribute(${JSON.stringify(attr.name)}, String(${attr.valueExpr}));`,
                        span: attr.span,
                    });
                }
                else {
                    const expr = compileValueExpr(attr.valueExpr, ctx);
                    target.push({
                        text: `${indent}__attr(${elVar}, ${JSON.stringify(attr.name)}, () => (${expr}));`,
                        span: attr.span,
                    });
                }
            }
            else if (attr.kind === "event") {
                const handler = buildEventHandler(attr.valueExpr ?? "() => {}", ctx, fnNames);
                target.push({
                    text: `${indent}__on(${elVar}, ${JSON.stringify(attr.name)}, ${handler});`,
                    span: attr.span,
                });
            }
            else if (attr.kind === "bind") {
                const sigTarget = (attr.valueExpr ?? "").trim();
                let resolvedSig = sigTarget;
                if (sigTarget.includes(".")) {
                    const dotIdx = sigTarget.lastIndexOf(".");
                    const storeObj = sigTarget.slice(0, dotIdx);
                    const propName = sigTarget.slice(dotIdx + 1);
                    resolvedSig = `${storeObj}.$signals.${propName}`;
                }
                if (attr.name === "value") {
                    target.push({ text: `${indent}__bindValue(${elVar}, ${resolvedSig});`, span: attr.span });
                }
                else if (attr.name === "checked") {
                    target.push({ text: `${indent}__bindChecked(${elVar}, ${resolvedSig});`, span: attr.span });
                }
            }
            else if (attr.kind === "transition") {
                const duration = attr.valueExpr ? rewriteJsCode(attr.valueExpr, ctx) : "180";
                target.push({
                    text: `${indent}__transition(${elVar}, ${JSON.stringify(attr.name)}, ${duration});`,
                    span: attr.span,
                });
            }
            else if (attr.kind === "class") {
                const expr = attr.valueExpr ? rewriteJsCode(attr.valueExpr, ctx) : "true";
                target.push({
                    text: `${indent}__classToggle(${elVar}, ${JSON.stringify(attr.name)}, () => (${expr}));`,
                    span: attr.span,
                });
            }
            else if (attr.kind === "style") {
                const expr = attr.valueExpr ? compileValueExpr(attr.valueExpr, ctx) : '""';
                target.push({
                    text: `${indent}__styleProp(${elVar}, ${JSON.stringify(attr.name)}, () => (${expr}));`,
                    span: attr.span,
                });
            }
        }
        emitViewNodes(node.children, elVar, ctx, indent, target);
        target.push({ text: `${indent}${parentVar}.appendChild(${elVar});` });
    }
    function emitIfNode(node, parentVar, ctx, indent, target) {
        target.push({ text: `${indent}__if(${parentVar}, [`, span: node.span });
        for (const br of node.branches) {
            const condStr = br.condition !== null ? `() => Boolean(${rewriteJsCode(br.condition, ctx)})` : "null";
            const fragVar = nextVar("frag");
            target.push({ text: `${indent}  {`, span: br.span });
            target.push({ text: `${indent}    cond: ${condStr},` });
            target.push({ text: `${indent}    render(${fragVar}) {` });
            emitViewNodes(br.children, fragVar, ctx, `${indent}      `, target);
            target.push({ text: `${indent}    }` });
            target.push({ text: `${indent}  },` });
        }
        target.push({ text: `${indent}]);` });
    }
    function emitForNode(node, parentVar, ctx, indent, target) {
        const listExpr = rewriteJsCode(node.iterableExpr, ctx);
        const fragVar = nextVar("itemFrag");
        if (node.keyExpr) {
            const idxParam = node.indexVar ?? nextVar("idx");
            const keyCtx = {
                ...ctx,
                shadowed: new Set([...ctx.shadowed, node.itemVar, idxParam]),
            };
            const keyCode = rewriteJsCode(node.keyExpr, keyCtx);
            // Inside keyed loop body, itemVar and indexVar are fine-grained $state signals
            const bodyStates = new Set(ctx.states);
            bodyStates.add(node.itemVar);
            if (node.indexVar)
                bodyStates.add(node.indexVar);
            const bodyShadowed = new Set(ctx.shadowed);
            bodyShadowed.delete(node.itemVar);
            if (node.indexVar)
                bodyShadowed.delete(node.indexVar);
            const loopCtx = {
                ...ctx,
                states: bodyStates,
                shadowed: bodyShadowed,
            };
            const bodyParams = `${fragVar}, ${node.itemVar}, ${idxParam}`;
            target.push({
                text: `${indent}__forKeyed(${parentVar}, () => (${listExpr}), (${node.itemVar}, ${idxParam}) => (${keyCode}), (${bodyParams}) => {`,
                span: node.span,
            });
            emitViewNodes(node.children, fragVar, loopCtx, `${indent}  `, target);
            target.push({ text: `${indent}});` });
            return;
        }
        const loopShadowed = new Set(ctx.shadowed);
        loopShadowed.add(node.itemVar);
        if (node.indexVar)
            loopShadowed.add(node.indexVar);
        const loopCtx = { ...ctx, shadowed: loopShadowed };
        const params = node.indexVar
            ? `${fragVar}, ${node.itemVar}, ${node.indexVar}`
            : `${fragVar}, ${node.itemVar}`;
        target.push({
            text: `${indent}__for(${parentVar}, () => (${listExpr}), (${params}) => {`,
            span: node.span,
        });
        emitViewNodes(node.children, fragVar, loopCtx, `${indent}  `, target);
        target.push({ text: `${indent}});` });
    }
    function emitRouterNode(node, parentVar, ctx, indent, target) {
        target.push({ text: `${indent}__router(${parentVar}, [`, span: node.span });
        for (const r of node.routes) {
            const fragVar = nextVar("routeFrag");
            const paramsVar = r.paramsVar ?? nextVar("routeParams");
            const routeCtx = r.paramsVar
                ? { ...ctx, shadowed: new Set([...ctx.shadowed, r.paramsVar]) }
                : ctx;
            target.push({ text: `${indent}  {`, span: r.span });
            target.push({ text: `${indent}    path: ${JSON.stringify(r.path)},` });
            target.push({ text: `${indent}    render(${fragVar}, ${paramsVar}) {` });
            emitViewNodes(r.children, fragVar, routeCtx, `${indent}      `, target);
            target.push({ text: `${indent}    }` });
            target.push({ text: `${indent}  },` });
        }
        target.push({ text: `${indent}]);` });
    }
    function emitAwaitNode(node, parentVar, ctx, indent, target) {
        const resExpr = rewriteJsCode(node.expr, ctx);
        target.push({
            text: `${indent}__await(${parentVar}, () => (${resExpr}), {`,
            span: node.span,
        });
        if (node.pending) {
            const fragVar = nextVar("pending");
            target.push({ text: `${indent}  pending(${fragVar}) {` });
            emitViewNodes(node.pending, fragVar, ctx, `${indent}    `, target);
            target.push({ text: `${indent}  },` });
        }
        if (node.thenBody) {
            const fragVar = nextVar("then");
            const dataVar = node.thenVar ?? nextVar("data");
            const thenCtx = node.thenVar
                ? { ...ctx, shadowed: new Set([...ctx.shadowed, node.thenVar]) }
                : ctx;
            target.push({ text: `${indent}  then(${fragVar}, ${dataVar}) {` });
            emitViewNodes(node.thenBody, fragVar, thenCtx, `${indent}    `, target);
            target.push({ text: `${indent}  },` });
        }
        if (node.errorBody) {
            const fragVar = nextVar("errFrag");
            const errVar = node.errorVar ?? nextVar("err");
            const errCtx = node.errorVar
                ? { ...ctx, shadowed: new Set([...ctx.shadowed, node.errorVar]) }
                : ctx;
            target.push({ text: `${indent}  error(${fragVar}, ${errVar}) {` });
            emitViewNodes(node.errorBody, fragVar, errCtx, `${indent}    `, target);
            target.push({ text: `${indent}  },` });
        }
        target.push({ text: `${indent}});` });
    }
    if (comp.view) {
        emitViewNodes(comp.view, "__parent", baseCtx, "  ", out);
    }
    for (const lc of comp.lifecycles) {
        if (lc.kind === "mount") {
            const body = rewriteJsCode(lc.bodyCode, baseCtx);
            out.push({
                text: `  (() => { const __res = (() => {${body}})(); if (typeof __res === "function") __onCleanup(__res); })();`,
                span: lc.span,
            });
        }
    }
    out.push({ text: `}` });
    return { scopedCss, scopeId };
}
function wrapResourceFetcher(fetcherExpr, ctx) {
    const trimmed = fetcherExpr.trim();
    const arrowOrFn = /^(?:async\s+)?(?:\([^)]*\)|[a-zA-Z_$][a-zA-Z0-9_$]*)\s*=>/.test(trimmed) ||
        /^(?:async\s+)?function\b/.test(trimmed);
    const rewritten = rewriteJsCode(trimmed, ctx);
    return arrowOrFn ? rewritten : `() => (${rewritten})`;
}
function buildEventHandler(expr, ctx, fnNames) {
    const trimmed = expr.trim();
    const arrowMatch = trimmed.match(/^(?:\(([^)]*)\)|([a-zA-Z_$][a-zA-Z0-9_$]*))\s*=>([\s\S]+)$/);
    if (arrowMatch) {
        const rawParams = arrowMatch[1] ?? arrowMatch[2] ?? "";
        const paramNames = rawParams
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean);
        const body = arrowMatch[3].trim();
        const fnCtx = {
            ...ctx,
            shadowed: new Set([...ctx.shadowed, ...paramNames]),
        };
        const rewrittenBody = rewriteJsCode(body, fnCtx);
        return `(${rawParams}) => ${rewrittenBody}`;
    }
    if (/^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(trimmed) && fnNames.has(trimmed)) {
        return trimmed;
    }
    const inlineCtx = {
        ...ctx,
        shadowed: new Set([...ctx.shadowed, "e"]),
    };
    const rewritten = rewriteJsCode(trimmed, inlineCtx);
    return `(e) => { ${rewritten}; }`;
}
function compileValueExpr(rawExpr, ctx) {
    const trimmed = rawExpr.trim();
    if ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
        (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
        const inner = trimmed.slice(1, -1);
        const parts = parseInterpolatedText(inner);
        if (parts.some((p) => p.kind === "expr")) {
            const templateChunks = parts.map((p) => {
                if (p.kind === "literal")
                    return escapeTemplateLiteral(p.value);
                return `\${(${rewriteJsCode(p.expr, ctx)}) ?? ""}`;
            });
            return `\`${templateChunks.join("")}\``;
        }
    }
    return rewriteJsCode(rawExpr, ctx);
}
function isPureLiteral(expr) {
    const t = expr.trim();
    if (/^"[^"\\]*"$/.test(t) || /^'[^'\\]*'$/.test(t)) {
        return !t.includes("{");
    }
    return /^-?\d+(\.\d+)?$/.test(t) || t === "true" || t === "false";
}
function escapeTemplateLiteral(str) {
    return str.replace(/\\/g, "\\\\").replace(/`/g, "\\`").replace(/\$\{/g, "\\${");
}
function generateHtmlShell(title) {
    return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(title)}</title>
  <style>
    *, *::before, *::after { box-sizing: border-box; }
    body { margin: 0; font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; }
  </style>
</head>
<body>
  <div id="app"></div>
  <script type="module" src="./app.js"></script>
</body>
</html>
`;
}
function escapeHtml(s) {
    return s
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
}
//# sourceMappingURL=compiler-core.js.map