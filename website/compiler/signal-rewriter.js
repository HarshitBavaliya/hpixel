const COMPOUND_OPS = {
    "+=": "+",
    "-=": "-",
    "*=": "*",
    "/=": "/",
    "%=": "%",
};
/**
 * Rewrites HPixel signal/prop reads and writes in JS expressions or blocks:
 * - state read: `count` -> `count.get()`
 * - state write: `count = x` -> `count.set(x)`
 * - compound write: `count += x` -> `count.update(__v => __v + (x))`
 * - inc/dec: `count++` / `++count` -> `count.update(__v => __v + 1)`
 * - derived read: `doubled` -> `doubled.get()`
 * - prop read: `title` -> `__prop_title()`
 */
export function rewriteJsCode(code, ctx) {
    // Collect local `let`/`const`/`var` bindings in this block so we respect shadowing
    const localShadowed = new Set(ctx.shadowed);
    collectLocalDecls(code, localShadowed);
    const fullCtx = { ...ctx, shadowed: localShadowed };
    return rewriteSegment(code, fullCtx);
}
function collectLocalDecls(code, out) {
    const declRe = /\b(?:let|const|var)\s+([a-zA-Z_$][a-zA-Z0-9_$]*)/g;
    let m;
    while ((m = declRe.exec(code)) !== null) {
        if (m[1])
            out.add(m[1]);
    }
}
function rewriteSegment(code, ctx) {
    let out = "";
    let i = 0;
    const len = code.length;
    while (i < len) {
        const ch = code[i];
        // Line comment
        if (ch === "/" && code[i + 1] === "/") {
            const end = code.indexOf("\n", i);
            if (end === -1) {
                out += code.slice(i);
                break;
            }
            out += code.slice(i, end);
            i = end;
            continue;
        }
        // Block comment
        if (ch === "/" && code[i + 1] === "*") {
            const end = code.indexOf("*/", i + 2);
            if (end === -1) {
                out += code.slice(i);
                break;
            }
            out += code.slice(i, end + 2);
            i = end + 2;
            continue;
        }
        // Single or double quoted string
        if (ch === '"' || ch === "'") {
            const start = i;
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
            out += code.slice(start, i);
            continue;
        }
        // Template literal with ${...}
        if (ch === "`") {
            out += "`";
            i++;
            while (i < len) {
                if (code[i] === "\\") {
                    out += code.slice(i, i + 2);
                    i += 2;
                    continue;
                }
                if (code[i] === "`") {
                    out += "`";
                    i++;
                    break;
                }
                if (code[i] === "$" && code[i + 1] === "{") {
                    out += "${";
                    i += 2;
                    const exprStart = i;
                    let depth = 1;
                    let q = null;
                    while (i < len && depth > 0) {
                        const c = code[i];
                        if (q) {
                            if (c === q && code[i - 1] !== "\\")
                                q = null;
                            i++;
                            continue;
                        }
                        if (c === '"' || c === "'" || c === "`") {
                            q = c;
                            i++;
                            continue;
                        }
                        if (c === "{")
                            depth++;
                        else if (c === "}")
                            depth--;
                        i++;
                    }
                    const inner = code.slice(exprStart, i - 1);
                    out += rewriteSegment(inner, ctx) + "}";
                    continue;
                }
                out += code[i];
                i++;
            }
            continue;
        }
        // Prefix ++ident or --ident on state
        if ((ch === "+" && code[i + 1] === "+") || (ch === "-" && code[i + 1] === "-")) {
            const op = ch === "+" ? "+" : "-";
            let j = i + 2;
            while (j < len && /\s/.test(code[j]))
                j++;
            if (j < len && isIdentStart(code[j])) {
                const idStart = j;
                while (j < len && isIdentPart(code[j]))
                    j++;
                const ident = code.slice(idStart, j);
                if (ctx.states.has(ident) && !ctx.shadowed.has(ident) && !isMemberAccess(code, i)) {
                    out += `${ident}.update(__v => __v ${op} 1)`;
                    i = j;
                    continue;
                }
            }
        }
        // Identifier
        if (isIdentStart(ch)) {
            const start = i;
            i++;
            while (i < len && isIdentPart(code[i]))
                i++;
            const ident = code.slice(start, i);
            // Skip property access after '.'
            if (isMemberAccess(code, start)) {
                out += ident;
                continue;
            }
            // Skip object literal property key `ident:` (unless ternary `? a : b`)
            const nextNonWs = skipWs(code, i);
            if (code[nextNonWs] === ":" && !isTernaryContext(code, start)) {
                out += ident;
                continue;
            }
            // Check if ident is a tracked symbol
            if (!ctx.shadowed.has(ident)) {
                if (ctx.states.has(ident)) {
                    // Postfix ++ / --
                    if (code.startsWith("++", nextNonWs) || code.startsWith("--", nextNonWs)) {
                        const op = code[nextNonWs] === "+" ? "+" : "-";
                        out += `${ident}.update(__v => __v ${op} 1)`;
                        i = nextNonWs + 2;
                        continue;
                    }
                    // Assignment: `ident = rhs` (not `==`, `===`, `=>`)
                    if (code[nextNonWs] === "=" &&
                        code[nextNonWs + 1] !== "=" &&
                        code[nextNonWs + 1] !== ">") {
                        const { rhs, endIndex } = readRhsExpression(code, nextNonWs + 1);
                        const rewrittenRhs = rewriteSegment(rhs, ctx);
                        out += `${ident}.set(${rewrittenRhs})`;
                        i = endIndex;
                        continue;
                    }
                    // Compound assignment: +=, -=, *=, /=, %=
                    const compOp = code.slice(nextNonWs, nextNonWs + 2);
                    if (compOp in COMPOUND_OPS) {
                        const { rhs, endIndex } = readRhsExpression(code, nextNonWs + 2);
                        const rewrittenRhs = rewriteSegment(rhs, ctx);
                        out += `${ident}.update(__v => __v ${COMPOUND_OPS[compOp]} (${rewrittenRhs}))`;
                        i = endIndex;
                        continue;
                    }
                    // Shorthand object property `{ count }` -> `{ count: count.get() }`
                    if (isObjectShorthand(code, start, nextNonWs)) {
                        out += `${ident}: ${ident}.get()`;
                        continue;
                    }
                    out += `${ident}.get()`;
                    continue;
                }
                if (ctx.deriveds.has(ident)) {
                    if (isObjectShorthand(code, start, nextNonWs)) {
                        out += `${ident}: ${ident}.get()`;
                    }
                    else {
                        out += `${ident}.get()`;
                    }
                    continue;
                }
                if (ctx.props.has(ident)) {
                    if (isObjectShorthand(code, start, nextNonWs)) {
                        out += `${ident}: __prop_${ident}()`;
                    }
                    else {
                        out += `__prop_${ident}()`;
                    }
                    continue;
                }
            }
            out += ident;
            continue;
        }
        out += ch;
        i++;
    }
    return out;
}
function readRhsExpression(code, start) {
    let i = start;
    while (i < code.length && (code[i] === " " || code[i] === "\t"))
        i++;
    const exprStart = i;
    let paren = 0;
    let bracket = 0;
    let brace = 0;
    let quote = null;
    while (i < code.length) {
        const ch = code[i];
        if (quote) {
            if (ch === "\\" && i + 1 < code.length) {
                i += 2;
                continue;
            }
            if (ch === quote)
                quote = null;
            i++;
            continue;
        }
        if (ch === '"' || ch === "'" || ch === "`") {
            quote = ch;
            i++;
            continue;
        }
        if (paren === 0 && bracket === 0 && brace === 0) {
            if (ch === ";" || ch === "," || ch === ")" || ch === "]" || ch === "}" || ch === "\n") {
                break;
            }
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
        i++;
    }
    return { rhs: code.slice(exprStart, i).trim(), endIndex: i };
}
function skipWs(code, idx) {
    let i = idx;
    while (i < code.length && /\s/.test(code[i]))
        i++;
    return i;
}
function isMemberAccess(code, identStart) {
    let i = identStart - 1;
    while (i >= 0 && /\s/.test(code[i]))
        i--;
    return i >= 0 && code[i] === "." && code[i - 1] !== ".";
}
function isTernaryContext(code, identStart) {
    let depth = 0;
    for (let i = identStart - 1; i >= 0; i--) {
        const ch = code[i];
        if (ch === ")" || ch === "}" || ch === "]")
            depth++;
        else if (ch === "(" || ch === "{" || ch === "[") {
            if (depth === 0)
                return false;
            depth--;
        }
        else if (depth === 0 && ch === "?") {
            return true;
        }
        else if (depth === 0 && (ch === ";" || ch === ",")) {
            return false;
        }
    }
    return false;
}
function isObjectShorthand(code, identStart, afterIdent) {
    let prev = identStart - 1;
    while (prev >= 0 && /\s/.test(code[prev]))
        prev--;
    if (prev < 0 || (code[prev] !== "{" && code[prev] !== ","))
        return false;
    return code[afterIdent] === "," || code[afterIdent] === "}";
}
function isIdentStart(ch) {
    return (ch >= "a" && ch <= "z") || (ch >= "A" && ch <= "Z") || ch === "_" || ch === "$";
}
function isIdentPart(ch) {
    return isIdentStart(ch) || (ch >= "0" && ch <= "9");
}
//# sourceMappingURL=signal-rewriter.js.map