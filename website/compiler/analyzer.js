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
export function isTypeAssignable(actual, expected, typeDefs) {
    if (actual === "unknown" || expected === "any" || expected === "unknown")
        return true;
    const normExpected = expected.trim();
    if (normExpected.includes("|")) {
        return normExpected
            .split("|")
            .map((s) => s.trim())
            .some((branch) => isTypeAssignable(actual, branch, typeDefs));
    }
    if (normExpected.endsWith("[]") && actual === "array")
        return true;
    if (normExpected === "Array" && actual === "array")
        return true;
    if (typeDefs?.has(normExpected) && actual === "object")
        return true;
    if (actual.includes("|")) {
        return actual
            .split("|")
            .map((s) => s.trim())
            .every((branch) => isTypeAssignable(branch, normExpected, typeDefs));
    }
    return actual === normExpected;
}
function splitTopLevelArgs(input) {
    const out = [];
    let cur = "";
    let paren = 0;
    let bracket = 0;
    let brace = 0;
    let quote = null;
    for (let i = 0; i < input.length; i++) {
        const ch = input[i];
        if (quote) {
            cur += ch;
            if (ch === quote && input[i - 1] !== "\\")
                quote = null;
            continue;
        }
        if (ch === '"' || ch === "'" || ch === "`") {
            quote = ch;
            cur += ch;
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
        else if (ch === "," && paren === 0 && bracket === 0 && brace === 0) {
            if (cur.trim())
                out.push(cur.trim());
            cur = "";
            continue;
        }
        cur += ch;
    }
    if (cur.trim())
        out.push(cur.trim());
    return out;
}
function parseObjectLiteralEntries(expr) {
    const trimmed = expr.trim();
    if (!trimmed.startsWith("{") || !trimmed.endsWith("}"))
        return null;
    const inner = trimmed.slice(1, -1).trim();
    if (!inner)
        return new Map();
    const map = new Map();
    for (const part of splitTopLevelArgs(inner)) {
        const colonIdx = part.indexOf(":");
        if (colonIdx === -1) {
            if (/^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(part)) {
                map.set(part, part);
            }
            continue;
        }
        const k = part.slice(0, colonIdx).trim().replace(/^["']|["']$/g, "");
        const v = part.slice(colonIdx + 1).trim();
        map.set(k, v);
    }
    return map;
}
function validateValueAgainstType(rawExpr, expectedType, typeEnv, typeDefs, loc, label, diagnostics, code = "HP301") {
    const normExpected = expectedType.trim();
    const inferred = inferExprType(rawExpr, typeEnv);
    if (!isTypeAssignable(inferred, normExpected, typeDefs)) {
        diagnostics.push({
            severity: "error",
            code,
            message: `Type '${inferred}' is not assignable to ${label} of type '${normExpected}'`,
            file: loc.file,
            line: loc.line,
            col: loc.col,
        });
        return;
    }
    // Deep check object literal against interface/type alias
    const fields = typeDefs.get(normExpected);
    if (fields) {
        const objEntries = parseObjectLiteralEntries(rawExpr);
        if (objEntries) {
            for (const [fName, fType] of fields) {
                const valExpr = objEntries.get(fName);
                if (valExpr === undefined) {
                    diagnostics.push({
                        severity: "error",
                        code,
                        message: `Missing property '${fName}: ${fType}' on ${label} of type '${normExpected}'`,
                        file: loc.file,
                        line: loc.line,
                        col: loc.col,
                    });
                }
                else {
                    const valType = inferExprType(valExpr, typeEnv);
                    if (!isTypeAssignable(valType, fType, typeDefs)) {
                        diagnostics.push({
                            severity: "error",
                            code,
                            message: `Property '${fName}' expects '${fType}', got '${valType}'`,
                            file: loc.file,
                            line: loc.line,
                            col: loc.col,
                        });
                    }
                }
            }
        }
    }
    // Deep check array literal elements against Type[]
    if (normExpected.endsWith("[]")) {
        const elemType = normExpected.slice(0, -2).trim();
        const trimmed = rawExpr.trim();
        if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
            const inner = trimmed.slice(1, -1).trim();
            if (inner) {
                for (const elemExpr of splitTopLevelArgs(inner)) {
                    validateValueAgainstType(elemExpr, elemType, typeEnv, typeDefs, loc, `${label} element`, diagnostics, code);
                }
            }
        }
    }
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
    const typeDefs = new Map();
    for (const t of program.types) {
        const fMap = new Map();
        for (const f of t.fields)
            fMap.set(f.name, f.typeName);
        typeDefs.set(t.name, fMap);
    }
    for (const imp of program.imports) {
        const localNames = [
            ...(imp.defaultName ? [imp.defaultName] : []),
            ...(imp.namespaceName ? [imp.namespaceName] : []),
            ...imp.named.map((n) => n.local),
        ];
        for (const localName of localNames) {
            if (availableComponents.has(localName)) {
                diagnostics.push({
                    severity: "error",
                    code: "HP001",
                    message: `Duplicate import '${localName}'`,
                    file: imp.span.file,
                    line: imp.span.line,
                    col: imp.span.col,
                });
            }
            availableComponents.add(localName);
        }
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
        analyzeStore(st, typeDefs, diagnostics);
    }
    for (const comp of program.components) {
        analyzeComponent(comp, availableComponents, componentPropTypes, typeDefs, diagnostics);
    }
    return diagnostics;
}
function analyzeStore(store, typeDefs, diagnostics) {
    const typeEnv = new Map();
    const stateTypes = new Map();
    const fnParamTypes = new Map();
    for (const fn of store.functions) {
        fnParamTypes.set(fn.name, fn.paramTypes);
    }
    for (const s of store.states) {
        const inferred = inferExprType(s.initExpr, typeEnv);
        const effective = s.typeAnnotation ?? inferred;
        typeEnv.set(s.name, effective);
        if (s.typeAnnotation) {
            stateTypes.set(s.name, s.typeAnnotation);
            validateValueAgainstType(s.initExpr, s.typeAnnotation, typeEnv, typeDefs, s.span, `state '${s.name}'`, diagnostics);
        }
    }
    for (const d of store.deriveds) {
        const inferred = inferExprType(d.expr, typeEnv);
        typeEnv.set(d.name, d.typeAnnotation ?? inferred);
        if (d.typeAnnotation) {
            validateValueAgainstType(d.expr, d.typeAnnotation, typeEnv, typeDefs, d.span, `derived '${d.name}'`, diagnostics);
        }
    }
    for (const fn of store.functions) {
        checkFunctionTypes(fn, stateTypes, typeEnv, typeDefs, fnParamTypes, diagnostics);
    }
}
function checkFunctionTypes(fn, stateTypes, outerEnv, typeDefs, fnParamTypes, diagnostics) {
    const localEnv = new Map(outerEnv);
    for (let i = 0; i < fn.params.length; i++) {
        const pName = fn.params[i];
        const pType = fn.paramTypes[i];
        if (pType)
            localEnv.set(pName, pType);
        else
            localEnv.delete(pName);
    }
    const assignRe = /\b([a-zA-Z_$][a-zA-Z0-9_$]*)\s*=(?![=>])\s*([^;\n}]+)/g;
    let m;
    while ((m = assignRe.exec(fn.bodyCode)) !== null) {
        const target = m[1];
        const rhs = m[2].trim();
        const expected = stateTypes.get(target);
        if (expected && !fn.params.includes(target)) {
            const actual = inferExprType(rhs, localEnv);
            if (!isTypeAssignable(actual, expected, typeDefs)) {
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
    checkCallArguments(fn.bodyCode, fnParamTypes, localEnv, typeDefs, fn.span, diagnostics);
    if (fn.returnType) {
        const retRe = /\breturn\s+([^;\n}]+)/g;
        while ((m = retRe.exec(fn.bodyCode)) !== null) {
            const expr = m[1].trim();
            const actual = inferExprType(expr, localEnv);
            if (!isTypeAssignable(actual, fn.returnType, typeDefs)) {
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
function checkCallArguments(code, fnParamTypes, env, typeDefs, loc, diagnostics) {
    const callRe = /\b([a-zA-Z_$][a-zA-Z0-9_$]*)\s*\(([^()]*)\)/g;
    let m;
    while ((m = callRe.exec(code)) !== null) {
        const fnName = m[1];
        const expectedParams = fnParamTypes.get(fnName);
        if (!expectedParams)
            continue;
        const rawArgs = m[2].trim() ? splitTopLevelArgs(m[2]) : [];
        for (let i = 0; i < Math.min(rawArgs.length, expectedParams.length); i++) {
            const expected = expectedParams[i];
            if (!expected)
                continue;
            const actual = inferExprType(rawArgs[i], env);
            if (!isTypeAssignable(actual, expected, typeDefs)) {
                diagnostics.push({
                    severity: "error",
                    code: "HP305",
                    message: `Argument ${i + 1} of '${fnName}' expects '${expected}', got '${actual}'`,
                    file: loc.file,
                    line: loc.line,
                    col: loc.col,
                });
            }
        }
    }
}
function checkMemberAccesses(expr, env, typeDefs, loc, diagnostics) {
    const propRe = /\b([a-zA-Z_$][a-zA-Z0-9_$]*)\.([a-zA-Z_$][a-zA-Z0-9_$]*)\b/g;
    let m;
    while ((m = propRe.exec(expr)) !== null) {
        const objName = m[1];
        const propName = m[2];
        const objType = env.get(objName);
        if (!objType)
            continue;
        const fields = typeDefs.get(objType);
        if (fields && !fields.has(propName)) {
            diagnostics.push({
                severity: "error",
                code: "HP306",
                message: `Property '${propName}' does not exist on type '${objType}'`,
                file: loc.file,
                line: loc.line,
                col: loc.col,
            });
        }
    }
}
function analyzeComponent(comp, availableComponents, componentPropTypes, typeDefs, diagnostics) {
    const declaredNames = new Map();
    const stateNames = new Set();
    const stateTypes = new Map();
    const typeEnv = new Map();
    const fnParamTypes = new Map();
    const usedNames = new Set();
    for (const fn of comp.functions) {
        fnParamTypes.set(fn.name, fn.paramTypes);
    }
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
        if (p.typeAnnotation && p.defaultExpr) {
            validateValueAgainstType(p.defaultExpr, p.typeAnnotation, typeEnv, typeDefs, p.span, `prop '${p.name}'`, diagnostics);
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
            validateValueAgainstType(s.initExpr, s.typeAnnotation, typeEnv, typeDefs, s.span, `state '${s.name}'`, diagnostics);
        }
        for (const ref of collectReferencedIdentifiers(s.initExpr))
            usedNames.add(ref);
    }
    for (const d of comp.deriveds) {
        registerDecl(d.name, "derived", d.span.line, d.span.col);
        const inferred = inferExprType(d.expr, typeEnv);
        typeEnv.set(d.name, d.typeAnnotation ?? inferred);
        if (d.typeAnnotation) {
            validateValueAgainstType(d.expr, d.typeAnnotation, typeEnv, typeDefs, d.span, `derived '${d.name}'`, diagnostics);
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
        checkFunctionTypes(fn, stateTypes, typeEnv, typeDefs, fnParamTypes, diagnostics);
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
    function visitViewScoped(nodes, scopedEnv) {
        for (const node of nodes) {
            if (node.kind === "text") {
                for (const part of node.parts) {
                    if (part.kind === "expr") {
                        checkMemberAccesses(part.expr, scopedEnv, typeDefs, node.span, diagnostics);
                        for (const ref of collectReferencedIdentifiers(part.expr))
                            usedNames.add(ref);
                    }
                }
            }
            else if (node.kind === "if") {
                for (const br of node.branches) {
                    if (br.condition) {
                        checkMemberAccesses(br.condition, scopedEnv, typeDefs, br.span, diagnostics);
                        for (const ref of collectReferencedIdentifiers(br.condition))
                            usedNames.add(ref);
                    }
                    visitViewScoped(br.children, scopedEnv);
                }
            }
            else if (node.kind === "for") {
                for (const ref of collectReferencedIdentifiers(node.iterableExpr))
                    usedNames.add(ref);
                const loopEnv = new Map(scopedEnv);
                const listType = inferExprType(node.iterableExpr, scopedEnv);
                if (listType.endsWith("[]")) {
                    loopEnv.set(node.itemVar, listType.slice(0, -2).trim());
                }
                if (node.indexVar)
                    loopEnv.set(node.indexVar, "number");
                if (node.keyExpr) {
                    checkMemberAccesses(node.keyExpr, loopEnv, typeDefs, node.span, diagnostics);
                    for (const ref of collectReferencedIdentifiers(node.keyExpr))
                        usedNames.add(ref);
                }
                visitViewScoped(node.children, loopEnv);
            }
            else if (node.kind === "router") {
                for (const r of node.routes)
                    visitViewScoped(r.children, scopedEnv);
            }
            else if (node.kind === "await") {
                for (const ref of collectReferencedIdentifiers(node.expr))
                    usedNames.add(ref);
                if (node.pending)
                    visitViewScoped(node.pending, scopedEnv);
                if (node.thenBody)
                    visitViewScoped(node.thenBody, scopedEnv);
                if (node.errorBody)
                    visitViewScoped(node.errorBody, scopedEnv);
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
                            validateValueAgainstType(attr.valueExpr, expectedType, scopedEnv, typeDefs, attr.span, `prop '${attr.name}' on '${node.tag}'`, diagnostics, "HP304");
                        }
                    }
                    if (attr.kind === "event" && attr.valueExpr) {
                        checkCallArguments(attr.valueExpr, fnParamTypes, scopedEnv, typeDefs, attr.span, diagnostics);
                    }
                    if (attr.valueExpr) {
                        checkMemberAccesses(attr.valueExpr, scopedEnv, typeDefs, attr.span, diagnostics);
                        const trimmed = attr.valueExpr.trim();
                        if (((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
                            (trimmed.startsWith("'") && trimmed.endsWith("'"))) &&
                            trimmed.includes("{")) {
                            for (const part of parseInterpolatedText(trimmed.slice(1, -1))) {
                                if (part.kind === "expr") {
                                    checkMemberAccesses(part.expr, scopedEnv, typeDefs, attr.span, diagnostics);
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
                visitViewScoped(node.children, scopedEnv);
            }
        }
    }
    if (comp.view) {
        visitViewScoped(comp.view, typeEnv);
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