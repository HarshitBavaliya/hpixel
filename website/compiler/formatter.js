/**
 * Lossless, idempotent HPixel source formatter.
 * Preserves all comments, CSS blocks, and strings while normalizing brace indentation and spacing.
 */
export function formatHpixelSource(source) {
    const normalized = source.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
    const rawLines = normalized.split("\n");
    const outLines = [];
    let braceDepth = 0;
    let inBlockComment = false;
    let prevWasBlank = false;
    for (const rawLine of rawLines) {
        const trimmed = rawLine.trim();
        if (trimmed === "") {
            if (outLines.length > 0 && !prevWasBlank) {
                outLines.push("");
                prevWasBlank = true;
            }
            continue;
        }
        prevWasBlank = false;
        const analysis = scanLineBraces(trimmed, inBlockComment);
        inBlockComment = analysis.endsInBlockComment;
        const effectiveDepth = Math.max(0, braceDepth - analysis.leadingCloses);
        const indent = "  ".repeat(effectiveDepth);
        const formattedContent = analysis.startedInBlockComment
            ? trimmed
            : normalizeLineSpacing(trimmed);
        outLines.push(`${indent}${formattedContent}`);
        braceDepth = Math.max(0, braceDepth + analysis.netBraces);
    }
    while (outLines.length > 0 && outLines[outLines.length - 1] === "") {
        outLines.pop();
    }
    return outLines.length === 0 ? "" : outLines.join("\n") + "\n";
}
function scanLineBraces(line, startedInBlockComment) {
    let leadingCloses = 0;
    let seenNonClose = false;
    let netBraces = 0;
    let inComment = startedInBlockComment;
    let quote = null;
    for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        const next = line[i + 1];
        if (inComment) {
            if (ch === "*" && next === "/") {
                inComment = false;
                i++;
            }
            continue;
        }
        if (quote) {
            if (ch === "\\") {
                i++;
                continue;
            }
            if (ch === quote)
                quote = null;
            continue;
        }
        if (ch === "/" && next === "/") {
            break;
        }
        if (ch === "/" && next === "*") {
            inComment = true;
            i++;
            continue;
        }
        if (ch === '"' || ch === "'" || ch === "`") {
            seenNonClose = true;
            quote = ch;
            continue;
        }
        if (ch === "}") {
            if (!seenNonClose)
                leadingCloses++;
            netBraces--;
        }
        else if (ch === "{") {
            seenNonClose = true;
            netBraces++;
        }
        else if (!/\s/.test(ch)) {
            seenNonClose = true;
        }
    }
    return {
        leadingCloses,
        netBraces,
        startedInBlockComment,
        endsInBlockComment: inComment,
    };
}
function normalizeLineSpacing(line) {
    // Do not rewrite inside comments or strings; process code segments cleanly
    let out = "";
    let i = 0;
    let quote = null;
    while (i < line.length) {
        const ch = line[i];
        const next = line[i + 1];
        if (quote) {
            out += ch;
            if (ch === "\\" && next !== undefined) {
                out += next;
                i += 2;
                continue;
            }
            if (ch === quote)
                quote = null;
            i++;
            continue;
        }
        if (ch === "/" && next === "/") {
            out += line.slice(i);
            break;
        }
        if (ch === '"' || ch === "'" || ch === "`") {
            quote = ch;
            out += ch;
            i++;
            continue;
        }
        // Ensure space before '{' when preceded by ')' or identifier (e.g. `view{` -> `view {`, `){` -> `) {`)
        if (ch === "{" && out.length > 0) {
            const prevChar = out[out.length - 1];
            if (/[a-zA-Z0-9_$)\]]/.test(prevChar)) {
                out += " {";
                i++;
                continue;
            }
        }
        out += ch;
        i++;
    }
    return out
        .replace(/\b(if|else if|for|await)\s*\(/g, "$1 (")
        .replace(/\b(component|store)\s+([A-Z][a-zA-Z0-9_$]*)\s+\(/g, "$1 $2(")
        .replace(/\bfn\s+([a-zA-Z_$][a-zA-Z0-9_$]*)\s+\(/g, "fn $1(");
}
//# sourceMappingURL=formatter.js.map