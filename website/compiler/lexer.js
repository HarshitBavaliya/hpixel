export class LexerError extends Error {
    file;
    line;
    col;
    constructor(file, line, col, message) {
        super(`${file}:${line}:${col} Lexer error: ${message}`);
        this.file = file;
        this.line = line;
        this.col = col;
    }
}
const MULTI_CHAR_OPS = [
    "===",
    "!==",
    "=>",
    "==",
    "!=",
    "<=",
    ">=",
    "&&",
    "||",
    "+=",
    "-=",
    "*=",
    "/=",
    "%=",
    "++",
    "--",
    "??",
    "?.",
    "...",
];
export function tokenize(source, file = "<input>") {
    const tokens = [];
    let i = 0;
    let line = 1;
    let col = 1;
    const len = source.length;
    function advance(count = 1) {
        for (let k = 0; k < count; k++) {
            const ch = source[i];
            if (ch === "\n") {
                line++;
                col = 1;
            }
            else {
                col++;
            }
            i++;
        }
    }
    while (i < len) {
        const ch = source[i];
        // Skip whitespace
        if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n") {
            advance();
            continue;
        }
        // Line comment
        if (ch === "/" && source[i + 1] === "/") {
            while (i < len && source[i] !== "\n") {
                advance();
            }
            continue;
        }
        // Block comment
        if (ch === "/" && source[i + 1] === "*") {
            const startLine = line;
            const startCol = col;
            advance(2);
            let closed = false;
            while (i < len) {
                if (source[i] === "*" && source[i + 1] === "/") {
                    advance(2);
                    closed = true;
                    break;
                }
                advance();
            }
            if (!closed) {
                throw new LexerError(file, startLine, startCol, "Unterminated block comment");
            }
            continue;
        }
        const start = i;
        const startLine = line;
        const startCol = col;
        // String literal ("..." or '...' or `...`)
        if (ch === '"' || ch === "'" || ch === "`") {
            const quote = ch;
            advance();
            let value = "";
            let closed = false;
            while (i < len) {
                const cur = source[i];
                if (cur === "\\") {
                    const next = source[i + 1];
                    if (next === undefined)
                        break;
                    if (next === "n")
                        value += "\n";
                    else if (next === "r")
                        value += "\r";
                    else if (next === "t")
                        value += "\t";
                    else if (next === "\\")
                        value += "\\";
                    else if (next === quote)
                        value += quote;
                    else if (next === "{" || next === "}")
                        value += "\\" + next;
                    else
                        value += next;
                    advance(2);
                    continue;
                }
                if (cur === quote) {
                    advance();
                    closed = true;
                    break;
                }
                if (cur === "\n" && quote !== "`") {
                    throw new LexerError(file, startLine, startCol, "Unterminated string literal");
                }
                value += cur;
                advance();
            }
            if (!closed) {
                throw new LexerError(file, startLine, startCol, "Unterminated string literal");
            }
            tokens.push({
                kind: "string",
                value,
                raw: source.slice(start, i),
                line: startLine,
                col: startCol,
                start,
                end: i,
            });
            continue;
        }
        // Number literal
        if (isDigit(ch) || (ch === "." && isDigit(source[i + 1] ?? ""))) {
            while (i < len && (isDigit(source[i]) || source[i] === "_")) {
                advance();
            }
            if (source[i] === "." && isDigit(source[i + 1] ?? "")) {
                advance();
                while (i < len && (isDigit(source[i]) || source[i] === "_")) {
                    advance();
                }
            }
            const raw = source.slice(start, i);
            tokens.push({
                kind: "number",
                value: raw.replace(/_/g, ""),
                raw,
                line: startLine,
                col: startCol,
                start,
                end: i,
            });
            continue;
        }
        // Identifier / keyword
        if (isIdentStart(ch)) {
            while (i < len && isIdentPart(source[i])) {
                advance();
            }
            const raw = source.slice(start, i);
            tokens.push({
                kind: "ident",
                value: raw,
                raw,
                line: startLine,
                col: startCol,
                start,
                end: i,
            });
            continue;
        }
        // Multi-char operators
        let matchedMulti = null;
        for (const op of MULTI_CHAR_OPS) {
            if (source.startsWith(op, i)) {
                matchedMulti = op;
                break;
            }
        }
        if (matchedMulti) {
            advance(matchedMulti.length);
            tokens.push({
                kind: "punct",
                value: matchedMulti,
                raw: matchedMulti,
                line: startLine,
                col: startCol,
                start,
                end: i,
            });
            continue;
        }
        // Single-char punctuation
        advance();
        tokens.push({
            kind: "punct",
            value: ch,
            raw: ch,
            line: startLine,
            col: startCol,
            start,
            end: i,
        });
    }
    tokens.push({
        kind: "eof",
        value: "",
        raw: "",
        line,
        col,
        start: len,
        end: len,
    });
    return tokens;
}
function isDigit(ch) {
    return ch >= "0" && ch <= "9";
}
function isIdentStart(ch) {
    return ((ch >= "a" && ch <= "z") ||
        (ch >= "A" && ch <= "Z") ||
        ch === "_" ||
        ch === "$");
}
function isIdentPart(ch) {
    return isIdentStart(ch) || isDigit(ch);
}
//# sourceMappingURL=lexer.js.map