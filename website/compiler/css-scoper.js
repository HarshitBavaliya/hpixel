/**
 * Deterministic component CSS scoping using FNV-1a 32-bit hashing.
 * Transforms component selectors so styles never leak outside their component.
 */
export function hashComponentScope(file, componentName) {
    const input = `${file}::${componentName}`;
    let hash = 0x811c9dc5;
    for (let i = 0; i < input.length; i++) {
        hash ^= input.charCodeAt(i);
        hash = Math.imul(hash, 0x01000193);
    }
    return `hp-${(hash >>> 0).toString(16).padStart(8, "0").slice(0, 6)}`;
}
/**
 * Scope a single CSS selector list (e.g. ".btn:hover, a > span") with `[data-hp-xxxxxx]`.
 */
function scopeSelectorList(selectorText, scopeAttr) {
    const parts = splitTopLevelCommas(selectorText);
    return parts
        .map((sel) => scopeSingleSelector(sel.trim(), scopeAttr))
        .filter(Boolean)
        .join(", ");
}
function splitTopLevelCommas(input) {
    const out = [];
    let cur = "";
    let parenDepth = 0;
    let bracketDepth = 0;
    let quote = null;
    for (let i = 0; i < input.length; i++) {
        const ch = input[i];
        if (quote) {
            cur += ch;
            if (ch === quote && input[i - 1] !== "\\")
                quote = null;
            continue;
        }
        if (ch === '"' || ch === "'") {
            quote = ch;
            cur += ch;
            continue;
        }
        if (ch === "(")
            parenDepth++;
        else if (ch === ")" && parenDepth > 0)
            parenDepth--;
        else if (ch === "[")
            bracketDepth++;
        else if (ch === "]" && bracketDepth > 0)
            bracketDepth--;
        else if (ch === "," && parenDepth === 0 && bracketDepth === 0) {
            out.push(cur);
            cur = "";
            continue;
        }
        cur += ch;
    }
    if (cur.trim().length > 0)
        out.push(cur);
    return out;
}
function scopeSingleSelector(selector, scopeAttr) {
    if (!selector)
        return "";
    if (selector === ":root" || selector === "html" || selector === "body") {
        return selector;
    }
    // Support explicit :global(...) escape hatch
    if (selector.startsWith(":global(") && selector.endsWith(")")) {
        return selector.slice(8, -1).trim();
    }
    // Split by combinators while preserving them
    const tokens = [];
    let cur = "";
    let bracketDepth = 0;
    let parenDepth = 0;
    let quote = null;
    for (let i = 0; i < selector.length; i++) {
        const ch = selector[i];
        if (quote) {
            cur += ch;
            if (ch === quote && selector[i - 1] !== "\\")
                quote = null;
            continue;
        }
        if (ch === '"' || ch === "'") {
            quote = ch;
            cur += ch;
            continue;
        }
        if (ch === "[")
            bracketDepth++;
        else if (ch === "]" && bracketDepth > 0)
            bracketDepth--;
        else if (ch === "(")
            parenDepth++;
        else if (ch === ")" && parenDepth > 0)
            parenDepth--;
        if (bracketDepth === 0 &&
            parenDepth === 0 &&
            (ch === " " || ch === ">" || ch === "+" || ch === "~")) {
            if (cur.length > 0) {
                tokens.push(cur);
                cur = "";
            }
            tokens.push(ch);
            continue;
        }
        cur += ch;
    }
    if (cur.length > 0)
        tokens.push(cur);
    return tokens
        .map((tok) => {
        if (tok === " " || tok === ">" || tok === "+" || tok === "~") {
            return tok;
        }
        return appendScopeToCompound(tok, scopeAttr);
    })
        .join("");
}
function appendScopeToCompound(compound, scopeAttr) {
    if (!compound)
        return "";
    if (compound === "*" || compound === ":root" || compound === "html" || compound === "body") {
        return compound;
    }
    if (compound.startsWith(":global(") && compound.endsWith(")")) {
        return compound.slice(8, -1).trim();
    }
    // Insert [data-hp-xxxxxx] before pseudo-elements/pseudo-classes (e.g. .btn:hover -> .btn[data-hp-xxx]:hover)
    let bracketDepth = 0;
    let parenDepth = 0;
    for (let i = 0; i < compound.length; i++) {
        const ch = compound[i];
        if (ch === "[")
            bracketDepth++;
        else if (ch === "]" && bracketDepth > 0)
            bracketDepth--;
        else if (ch === "(")
            parenDepth++;
        else if (ch === ")" && parenDepth > 0)
            parenDepth--;
        else if (ch === ":" && bracketDepth === 0 && parenDepth === 0) {
            const base = compound.slice(0, i);
            const pseudo = compound.slice(i);
            return `${base}[${scopeAttr}]${pseudo}`;
        }
    }
    return `${compound}[${scopeAttr}]`;
}
/**
 * Scope an entire CSS string for a given `scopeId` (e.g. `hp-a1b2c3`).
 */
export function scopeCss(rawCss, scopeId) {
    const scopeAttr = `data-${scopeId}`;
    return processCssBlock(rawCss, scopeAttr, false).trim();
}
function processCssBlock(css, scopeAttr, insideKeyframes) {
    let out = "";
    let i = 0;
    const len = css.length;
    while (i < len) {
        // Preserve whitespace
        if (/\s/.test(css[i])) {
            out += css[i];
            i++;
            continue;
        }
        // Preserve CSS comments
        if (css[i] === "/" && css[i + 1] === "*") {
            const end = css.indexOf("*/", i + 2);
            if (end === -1) {
                out += css.slice(i);
                break;
            }
            out += css.slice(i, end + 2);
            i = end + 2;
            continue;
        }
        // Read prelude up to `{` or `;`
        let prelude = "";
        let quote = null;
        while (i < len) {
            const ch = css[i];
            if (quote) {
                prelude += ch;
                if (ch === quote && css[i - 1] !== "\\")
                    quote = null;
                i++;
                continue;
            }
            if (ch === '"' || ch === "'") {
                quote = ch;
                prelude += ch;
                i++;
                continue;
            }
            if (ch === "{" || ch === ";")
                break;
            prelude += ch;
            i++;
        }
        if (i >= len) {
            out += prelude;
            break;
        }
        if (css[i] === ";") {
            out += prelude + ";";
            i++;
            continue;
        }
        // We hit `{` — extract balanced block
        const blockStart = i + 1;
        let depth = 1;
        i++;
        quote = null;
        while (i < len && depth > 0) {
            const ch = css[i];
            if (quote) {
                if (ch === quote && css[i - 1] !== "\\")
                    quote = null;
                i++;
                continue;
            }
            if (ch === '"' || ch === "'") {
                quote = ch;
                i++;
                continue;
            }
            if (ch === "/" && css[i + 1] === "*") {
                const end = css.indexOf("*/", i + 2);
                i = end === -1 ? len : end + 2;
                continue;
            }
            if (ch === "{")
                depth++;
            else if (ch === "}")
                depth--;
            i++;
        }
        const body = css.slice(blockStart, i - 1);
        const trimmedPrelude = prelude.trim();
        if (trimmedPrelude.startsWith("@")) {
            const lower = trimmedPrelude.toLowerCase();
            if (lower.startsWith("@keyframes") || lower.startsWith("@-webkit-keyframes")) {
                out += `${trimmedPrelude} {${body}}`;
            }
            else if (lower.startsWith("@media") || lower.startsWith("@supports") || lower.startsWith("@layer")) {
                const inner = processCssBlock(body, scopeAttr, false);
                out += `${trimmedPrelude} {\n${inner}\n}`;
            }
            else {
                out += `${trimmedPrelude} {${body}}`;
            }
        }
        else if (insideKeyframes) {
            out += `${trimmedPrelude} {${body}}`;
        }
        else {
            const scopedSel = scopeSelectorList(trimmedPrelude, scopeAttr);
            out += `${scopedSel} {${body}}`;
        }
    }
    return out;
}
//# sourceMappingURL=css-scoper.js.map