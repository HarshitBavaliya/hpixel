import { parseInterpolatedText } from "./parser.js";
/**
 * Simple conservative expression type inference for gradual HPixel type checking.
 * Returns "unknown" when type cannot be statically determined (avoiding false positives).
 */
export function inferExprType(rawExpr, env) {
    const expr = rawExpr.trim();
    if (!expr)
        return "unknown";
    if ((expr.startsWith('"') && expr.endsWith('"')) || (expr.startsWith("'") && expr.endsWith("'")) || (expr.startsWith("`") && expr.endsWith("`"))) {
        return "string";
    }
    if (/^-?\d+(\.\d+)?$/.test(expr))
        return "number";
    if (expr === "true" || expr === "false")
        return "boolean";
    if (expr === "null")
        return "null";
    if (expr === "undefined")
        return "undefined";
    if (expr.startsWith("[") && expr.endsWith("]"))
        return "array";
    if (expr.startsWith("{") && expr.endsWith("}"))
        return "object";
    // Bare identifier
    if (/^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(expr)) {
        return env.get(expr) ?? "unknown";
    }
    // Negation / comparison / logical operators at top level -> boolean
    if (expr.startsWith("!") && !expr.includes("?"))
        return "boolean";
    if (hasTopLevelBooleanOp(expr) && !expr.includes("?") && !expr.includes("=>")) {
        return "boolean";
    }
    // Ternary `cond ? a : b`
    const qIdx = expr.indexOf("?");
    const cIdx = expr.lastIndexOf(":");
    if (qIdx > 0 && cIdx > qIdx) {
        const tType = inferExprType(expr.slice(qIdx + 1, cIdx), env);
        const fType = inferExprType(expr.slice(cIdx + 1), env);
        if (tType === fType)
            return tType;
        if (tType !== "unknown" && fType !== "unknown")
            return `${tType} | ${fType}`;
        return "unknown";
    }
    // Arithmetic / string concatenation
    if (/[+\-*/%]/.test(expr) && !expr.includes("=>")) {
        if (/[\-*/%]/.test(expr))
            return "number";
        if (expr.includes('"') || expr.includes("'") || expr.includes("`"))
            return "string";
    }
    return "unknown";
}
function hasTopLevelBooleanOp(expr) {
    let paren = 0;
    let bracket = 0;
    let brace = 0;
    let quote = null;
    for (let i = 0; i < expr.length; i++) {
        const ch = expr[i];
        if (quote) {
            if (ch === "\\") {
                i++;
                continue;
            }
            if (ch === quote)
                quote = null;
            continue;
        }
        if (ch === '"' || ch === "'" || ch === "`") {
            quote = ch;
            continue;
        }
        if (ch === "(")
            paren++;
        else if (ch === ")" && paren > 0)
            paren--;
        else if (ch === "[")
            bracket++;
        else if (ch === "]" && bracket > 0)
            bracket--;
        else if (ch === "{")
            brace++;
        else if (ch === "}" && brace > 0)
            brace--;
        else if (paren === 0 && bracket === 0 && brace === 0) {
            if (expr.startsWith("===", i) ||
                expr.startsWith("!==", i) ||
                expr.startsWith("==", i) ||
                expr.startsWith("!=", i) ||
                expr.startsWith("<=", i) ||
                expr.startsWith(">=", i) ||
                expr.startsWith("&&", i) ||
                expr.startsWith("||", i)) {
                return true;
            }
            if ((ch === "<" || ch === ">") && expr[i - 1] !== "=") {
                return true;
            }
        }
    }
    return false;
}
export function isTypeAssignable(actual, expected) {
    if (actual === "unknown" || expected === "any" || expected === "unknown")
        return true;
    const normExpected = expected.trim();
    if (normExpected.includes("|")) {
        return normExpected
            .split("|")
            .map((s) => s.trim())
            .some((branch) => isTypeAssignable(actual, branch));
    }
    if (normExpected.endsWith("[]") && actual === "array")
        return true;
    if (normExpected === "Array" && actual === "array")
        return true;
    if (actual.includes("|")) {
        return actual
            .split("|")
            .map((s) => s.trim())
            .every((branch) => isTypeAssignable(branch, normExpected));
    }
    return actual === normExpected;
}
/**
 * Collect identifiers referenced in raw JS expressions/blocks (ignoring string literals).
 */
export function collectReferencedIdentifiers(code) {
    const refs = new Set();
    let i = 0;
    const len = code.length;
    while (i < len) {
        const ch = code[i];
        if (ch === "/" && code[i + 1] === "/") {
            while (i < len && code[i] !== "\n")
                i++;
            continue;
        }
        if (ch === "/" && code[i + 1] === "*") {
            const end = code.indexOf("*/", i + 2);
            i = end === -1 ? len : end + 2;
            continue;
        }
        if (ch === '"' || ch === "'" || ch === "`") {
            const quote = ch;
            i++;
            while (i < len) {
                if (code[i] === "\\") {
                    i += 2;
                    continue;
                }
                if (code[i] === quote) {
                    i++;
                    break;
                }
                i++;
            }
            continue;
        }
        if (/[a-zA-Z_$]/.test(ch)) {
            const start = i;
            i++;
            while (i < len && /[a-zA-Z0-9_$]/.test(code[i]))
                i++;
            // Skip member property access after '.' (e.g. item.name -> skip 'name')
            let k = start - 1;
            while (k >= 0 && /\s/.test(code[k]))
                k--;
            if (k >= 0 && code[k] === "." && code[k - 1] !== ".") {
                continue;
            }
            refs.add(code.slice(start, i));
            continue;
        }
        i++;
    }
    return refs;
}
export function analyzeProgram(program) {
    const diagnostics = [];
    const availableComponents = new Set(["Link"]);
    for (const imp of program.imports) {
        if (availableComponents.has(imp.name)) {
            diagnostics.push({
                severity: "error",
                code: "HP001",
                message: `Duplicate import '${imp.name}'`,
                file: imp.span.file,
                line: imp.span.line,
                col: imp.span.col,
            });
        }
        availableComponents.add(imp.name);
    }
    for (const st of program.stores) {
        availableComponents.add(st.name);
    }
    const componentPropTypes = new Map();
    for (const comp of program.components) {
        if (availableComponents.has(comp.name)) {
            diagnostics.push({
                severity: "error",
                code: "HP002",
                message: `Duplicate component '${comp.name}'`,
                file: comp.span.file,
                line: comp.span.line,
                col: comp.span.col,
            });
        }
        availableComponents.add(comp.name);
        const pMap = new Map();
        for (const p of comp.props) {
            if (p.typeAnnotation)
                pMap.set(p.name, p.typeAnnotation);
        }
        componentPropTypes.set(comp.name, pMap);
    }
    for (const st of program.stores) {
        analyzeStore(st, diagnostics);
    }
    for (const comp of program.components) {
        analyzeComponent(comp, availableComponents, componentPropTypes, diagnostics);
    }
    return diagnostics;
}
function analyzeStore(store, diagnostics) {
    const typeEnv = new Map();
    const stateTypes = new Map();
    for (const s of store.states) {
        const inferred = inferExprType(s.initExpr, typeEnv);
        const effective = s.typeAnnotation ?? inferred;
        typeEnv.set(s.name, effective);
        if (s.typeAnnotation) {
            stateTypes.set(s.name, s.typeAnnotation);
            if (!isTypeAssignable(inferred, s.typeAnnotation)) {
                diagnostics.push({
                    severity: "error",
                    code: "HP301",
                    message: `Type '${inferred}' is not assignable to state '${s.name}: ${s.typeAnnotation}'`,
                    file: s.span.file,
                    line: s.span.line,
                    col: s.span.col,
                });
            }
        }
    }
    for (const d of store.deriveds) {
        const inferred = inferExprType(d.expr, typeEnv);
        typeEnv.set(d.name, d.typeAnnotation ?? inferred);
        if (d.typeAnnotation && !isTypeAssignable(inferred, d.typeAnnotation)) {
            diagnostics.push({
                severity: "error",
                code: "HP301",
                message: `Type '${inferred}' is not assignable to derived '${d.name}: ${d.typeAnnotation}'`,
                file: d.span.file,
                line: d.span.line,
                col: d.span.col,
            });
        }
    }
    for (const fn of store.functions) {
        checkFunctionTypes(fn, stateTypes, typeEnv, diagnostics);
    }
}
function checkFunctionTypes(fn, stateTypes, outerEnv, diagnostics) {
    const localEnv = new Map(outerEnv);
    for (let i = 0; i < fn.params.length; i++) {
        const pName = fn.params[i];
        const pType = fn.paramTypes[i];
        if (pType)
            localEnv.set(pName, pType);
        else
            localEnv.delete(pName);
    }
    // Check `stateName = rhs` assignments
    const assignRe = /\b([a-zA-Z_$][a-zA-Z0-9_$]*)\s*=(?![=>])\s*([^;\n}]+)/g;
    let m;
    while ((m = assignRe.exec(fn.bodyCode)) !== null) {
        const target = m[1];
        const rhs = m[2].trim();
        const expected = stateTypes.get(target);
        if (expected && !fn.params.includes(target)) {
            const actual = inferExprType(rhs, localEnv);
            if (!isTypeAssignable(actual, expected)) {
                diagnostics.push({
                    severity: "error",
                    code: "HP302",
                    message: `Cannot assign '${actual}' to state '${target}' of type '${expected}'`,
                    file: fn.span.file,
                    line: fn.span.line,
                    col: fn.span.col,
                });
            }
        }
    }
    if (fn.returnType) {
        const retRe = /\breturn\s+([^;\n}]+)/g;
        while ((m = retRe.exec(fn.bodyCode)) !== null) {
            const expr = m[1].trim();
            const actual = inferExprType(expr, localEnv);
            if (!isTypeAssignable(actual, fn.returnType)) {
                diagnostics.push({
                    severity: "error",
                    code: "HP303",
                    message: `Return type '${actual}' is not assignable to '${fn.returnType}' in fn '${fn.name}'`,
                    file: fn.span.file,
                    line: fn.span.line,
                    col: fn.span.col,
                });
            }
        }
    }
}
function analyzeComponent(comp, availableComponents, componentPropTypes, diagnostics) {
    const declaredNames = new Map();
    const stateNames = new Set();
    const stateTypes = new Map();
    const typeEnv = new Map();
    const usedNames = new Set();
    function registerDecl(name, kind, line, col) {
        const existing = declaredNames.get(name);
        if (existing) {
            diagnostics.push({
                severity: "error",
                code: "HP003",
                message: `Duplicate declaration '${name}' (already declared as ${existing.kind} at ${existing.line}:${existing.col})`,
                file: comp.span.file,
                line,
                col,
            });
            return;
        }
        declaredNames.set(name, { kind, line, col });
    }
    for (const p of comp.props) {
        registerDecl(p.name, "prop", p.span.line, p.span.col);
        const inferred = p.defaultExpr ? inferExprType(p.defaultExpr, typeEnv) : "unknown";
        typeEnv.set(p.name, p.typeAnnotation ?? inferred);
        if (p.typeAnnotation && p.defaultExpr && !isTypeAssignable(inferred, p.typeAnnotation)) {
            diagnostics.push({
                severity: "error",
                code: "HP301",
                message: `Default value of type '${inferred}' is not assignable to prop '${p.name}: ${p.typeAnnotation}'`,
                file: p.span.file,
                line: p.span.line,
                col: p.span.col,
            });
        }
        if (p.defaultExpr) {
            for (const ref of collectReferencedIdentifiers(p.defaultExpr))
                usedNames.add(ref);
        }
    }
    for (const s of comp.states) {
        registerDecl(s.name, "state", s.span.line, s.span.col);
        stateNames.add(s.name);
        const inferred = inferExprType(s.initExpr, typeEnv);
        typeEnv.set(s.name, s.typeAnnotation ?? inferred);
        if (s.typeAnnotation) {
            stateTypes.set(s.name, s.typeAnnotation);
            if (!isTypeAssignable(inferred, s.typeAnnotation)) {
                diagnostics.push({
                    severity: "error",
                    code: "HP301",
                    message: `Type '${inferred}' is not assignable to state '${s.name}: ${s.typeAnnotation}'`,
                    file: s.span.file,
                    line: s.span.line,
                    col: s.span.col,
                });
            }
        }
        for (const ref of collectReferencedIdentifiers(s.initExpr))
            usedNames.add(ref);
    }
    for (const d of comp.deriveds) {
        registerDecl(d.name, "derived", d.span.line, d.span.col);
        const inferred = inferExprType(d.expr, typeEnv);
        typeEnv.set(d.name, d.typeAnnotation ?? inferred);
        if (d.typeAnnotation && !isTypeAssignable(inferred, d.typeAnnotation)) {
            diagnostics.push({
                severity: "error",
                code: "HP301",
                message: `Type '${inferred}' is not assignable to derived '${d.name}: ${d.typeAnnotation}'`,
                file: d.span.file,
                line: d.span.line,
                col: d.span.col,
            });
        }
        for (const ref of collectReferencedIdentifiers(d.expr))
            usedNames.add(ref);
    }
    for (const r of comp.resources) {
        registerDecl(r.name, "resource", r.span.line, r.span.col);
        for (const ref of collectReferencedIdentifiers(r.fetcherExpr))
            usedNames.add(ref);
    }
    for (const fn of comp.functions) {
        registerDecl(fn.name, "fn", fn.span.line, fn.span.col);
        checkFunctionTypes(fn, stateTypes, typeEnv, diagnostics);
        for (const ref of collectReferencedIdentifiers(fn.bodyCode)) {
            if (!fn.params.includes(ref))
                usedNames.add(ref);
        }
    }
    for (const eff of comp.effects) {
        for (const ref of collectReferencedIdentifiers(eff.bodyCode))
            usedNames.add(ref);
    }
    for (const lc of comp.lifecycles) {
        for (const ref of collectReferencedIdentifiers(lc.bodyCode))
            usedNames.add(ref);
    }
    if (comp.view) {
        walkView(comp.view, (node) => {
            if (node.kind === "text") {
                for (const part of node.parts) {
                    if (part.kind === "expr") {
                        for (const ref of collectReferencedIdentifiers(part.expr))
                            usedNames.add(ref);
                    }
                }
            }
            else if (node.kind === "if") {
                for (const br of node.branches) {
                    if (br.condition) {
                        for (const ref of collectReferencedIdentifiers(br.condition))
                            usedNames.add(ref);
                    }
                }
            }
            else if (node.kind === "for") {
                for (const ref of collectReferencedIdentifiers(node.iterableExpr))
                    usedNames.add(ref);
                if (node.keyExpr) {
                    for (const ref of collectReferencedIdentifiers(node.keyExpr))
                        usedNames.add(ref);
                }
            }
            else if (node.kind === "await") {
                for (const ref of collectReferencedIdentifiers(node.expr))
                    usedNames.add(ref);
            }
            else if (node.kind === "element") {
                if (node.isComponent && !availableComponents.has(node.tag)) {
                    diagnostics.push({
                        severity: "error",
                        code: "HP004",
                        message: `Unknown component '${node.tag}'. Did you forget to import it?`,
                        file: node.span.file,
                        line: node.span.line,
                        col: node.span.col,
                    });
                }
                const expectedPropTypes = node.isComponent ? componentPropTypes.get(node.tag) : undefined;
                for (const attr of node.attrs) {
                    if (expectedPropTypes && attr.kind === "attr" && attr.valueExpr) {
                        const expectedType = expectedPropTypes.get(attr.name);
                        if (expectedType) {
                            const actualType = inferExprType(attr.valueExpr, typeEnv);
                            if (!isTypeAssignable(actualType, expectedType)) {
                                diagnostics.push({
                                    severity: "error",
                                    code: "HP304",
                                    message: `Prop '${attr.name}' on '${node.tag}' expects '${expectedType}', got '${actualType}'`,
                                    file: attr.span.file,
                                    line: attr.span.line,
                                    col: attr.span.col,
                                });
                            }
                        }
                    }
                    if (attr.valueExpr) {
                        const trimmed = attr.valueExpr.trim();
                        if (((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
                            (trimmed.startsWith("'") && trimmed.endsWith("'"))) &&
                            trimmed.includes("{")) {
                            for (const part of parseInterpolatedText(trimmed.slice(1, -1))) {
                                if (part.kind === "expr") {
                                    for (const ref of collectReferencedIdentifiers(part.expr))
                                        usedNames.add(ref);
                                }
                            }
                        }
                        for (const ref of collectReferencedIdentifiers(attr.valueExpr))
                            usedNames.add(ref);
                    }
                    if (attr.kind === "bind") {
                        const target = attr.valueExpr?.trim() ?? "";
                        const isStoreTarget = /^[a-zA-Z_$][a-zA-Z0-9_$]*\.[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(target);
                        if (!target || (!stateNames.has(target) && !isStoreTarget)) {
                            diagnostics.push({
                                severity: "error",
                                code: "HP005",
                                message: `'bind:${attr.name}' must target a state variable or store field, got '${attr.valueExpr ?? ""}'`,
                                file: attr.span.file,
                                line: attr.span.line,
                                col: attr.span.col,
                            });
                        }
                        if (attr.name !== "value" && attr.name !== "checked") {
                            diagnostics.push({
                                severity: "error",
                                code: "HP006",
                                message: `Unsupported binding 'bind:${attr.name}' (supported: bind:value, bind:checked)`,
                                file: attr.span.file,
                                line: attr.span.line,
                                col: attr.span.col,
                            });
                        }
                    }
                }
                // Accessibility smart checks on HTML elements
                if (!node.isComponent) {
                    const attrNames = new Set(node.attrs.map((a) => a.name));
                    if (node.tag === "img" && !attrNames.has("alt")) {
                        diagnostics.push({
                            severity: "warning",
                            code: "HP101",
                            message: "<img> element is missing an 'alt' attribute for accessibility",
                            file: node.span.file,
                            line: node.span.line,
                            col: node.span.col,
                        });
                    }
                    const hasClick = node.attrs.some((a) => a.kind === "event" && a.name === "click");
                    if ((node.tag === "div" || node.tag === "span") && hasClick && !attrNames.has("role")) {
                        diagnostics.push({
                            severity: "warning",
                            code: "HP102",
                            message: `Interactive <${node.tag}> has 'on:click' without a 'role' attribute (prefer <button> or add role="button")`,
                            file: node.span.file,
                            line: node.span.line,
                            col: node.span.col,
                        });
                    }
                    if (node.tag === "button" && node.children.length === 0 && !attrNames.has("aria-label")) {
                        diagnostics.push({
                            severity: "warning",
                            code: "HP103",
                            message: "<button> has no content or 'aria-label'",
                            file: node.span.file,
                            line: node.span.line,
                            col: node.span.col,
                        });
                    }
                }
            }
        });
    }
    for (const s of comp.states) {
        if (!usedNames.has(s.name)) {
            diagnostics.push({
                severity: "warning",
                code: "HP201",
                message: `Unused state variable '${s.name}'`,
                file: s.span.file,
                line: s.span.line,
                col: s.span.col,
            });
        }
    }
    for (const d of comp.deriveds) {
        if (!usedNames.has(d.name)) {
            diagnostics.push({
                severity: "warning",
                code: "HP202",
                message: `Unused derived value '${d.name}'`,
                file: d.span.file,
                line: d.span.line,
                col: d.span.col,
            });
        }
    }
    for (const fn of comp.functions) {
        if (!usedNames.has(fn.name)) {
            diagnostics.push({
                severity: "warning",
                code: "HP203",
                message: `Unused function '${fn.name}'`,
                file: fn.span.file,
                line: fn.span.line,
                col: fn.span.col,
            });
        }
    }
}
function walkView(nodes, visitor) {
    for (const node of nodes) {
        visitor(node);
        if (node.kind === "element") {
            walkView(node.children, visitor);
        }
        else if (node.kind === "if") {
            for (const br of node.branches)
                walkView(br.children, visitor);
        }
        else if (node.kind === "for") {
            walkView(node.children, visitor);
        }
        else if (node.kind === "router") {
            for (const r of node.routes)
                walkView(r.children, visitor);
        }
        else if (node.kind === "await") {
            if (node.pending)
                walkView(node.pending, visitor);
            if (node.thenBody)
                walkView(node.thenBody, visitor);
            if (node.errorBody)
                walkView(node.errorBody, visitor);
        }
    }
}
//# sourceMappingURL=analyzer.js.map