import { tokenize } from "./lexer.js";
export class ParseError extends Error {
    file;
    line;
    col;
    constructor(file, line, col, message) {
        super(`${file}:${line}:${col} Parse error: ${message}`);
        this.file = file;
        this.line = line;
        this.col = col;
    }
}
const CONTINUATION_OPS = new Set([
    "+",
    "-",
    "*",
    "/",
    "%",
    "&&",
    "||",
    "??",
    "?",
    ":",
    ".",
    "?.",
    ",",
    "=>",
    "=",
    "==",
    "!=",
    "===",
    "!==",
    "<",
    ">",
    "<=",
    ">=",
]);
const NEXT_LINE_CONTINUATION = new Set([".", "?.", "?", ":", "&&", "||", "??"]);
export function parse(source, file = "<input>") {
    const tokens = tokenize(source, file);
    let pos = 0;
    function peek(offset = 0) {
        const idx = Math.min(pos + offset, tokens.length - 1);
        return tokens[idx];
    }
    function prev() {
        return tokens[Math.max(0, pos - 1)];
    }
    function advance() {
        const tok = peek();
        if (pos < tokens.length - 1)
            pos++;
        return tok;
    }
    function check(kind, value) {
        const tok = peek();
        if (tok.kind !== kind)
            return false;
        if (value !== undefined && tok.value !== value)
            return false;
        return true;
    }
    function match(kind, value) {
        if (!check(kind, value))
            return false;
        advance();
        return true;
    }
    function expect(kind, value, msg) {
        const tok = peek();
        if (!check(kind, value)) {
            const expected = value ? `'${value}'` : kind;
            throw new ParseError(file, tok.line, tok.col, msg ?? `Expected ${expected}, got '${tok.value || tok.kind}'`);
        }
        return advance();
    }
    function spanFrom(startTok, endTok = prev()) {
        return {
            file,
            line: startTok.line,
            col: startTok.col,
            endLine: endTok.line,
            endCol: endTok.col,
        };
    }
    function readOptionalTypeAnnotation() {
        if (!match("punct", ":"))
            return null;
        const startTok = peek();
        let angle = 0;
        let paren = 0;
        let bracket = 0;
        const typeStart = startTok.start;
        while (!check("eof")) {
            const tok = peek();
            if (angle === 0 && paren === 0 && bracket === 0) {
                if (tok.kind === "punct" &&
                    (tok.value === "=" || tok.value === "," || tok.value === ")" || tok.value === "{" || tok.value === ";")) {
                    break;
                }
            }
            if (tok.kind === "punct") {
                if (tok.value === "<")
                    angle++;
                else if (tok.value === ">" && angle > 0)
                    angle--;
                else if (tok.value === "(")
                    paren++;
                else if (tok.value === ")" && paren > 0)
                    paren--;
                else if (tok.value === "[")
                    bracket++;
                else if (tok.value === "]" && bracket > 0)
                    bracket--;
            }
            advance();
        }
        if (peek().start === typeStart) {
            throw new ParseError(file, startTok.line, startTok.col, "Expected type name after ':'");
        }
        return source.slice(typeStart, prev().end).trim();
    }
    function consumeOptionalSemi() {
        match("punct", ";");
    }
    /**
     * Capture a JS expression inside a declaration (`state x = ...`, `derived y = ...`).
     */
    function readDeclarationExpression() {
        const startTok = peek();
        if (startTok.kind === "eof" || check("punct", ";") || check("punct", "}")) {
            throw new ParseError(file, startTok.line, startTok.col, "Expected expression");
        }
        let paren = 0;
        let bracket = 0;
        let brace = 0;
        const exprStart = startTok.start;
        while (!check("eof")) {
            const tok = peek();
            if (paren === 0 && bracket === 0 && brace === 0) {
                if (tok.kind === "punct" && (tok.value === ";" || tok.value === "}")) {
                    break;
                }
                if (pos > 0) {
                    const p = prev();
                    if (p.end >= exprStart && tok.line > p.line) {
                        const prevCont = p.kind === "punct" && CONTINUATION_OPS.has(p.value);
                        const nextCont = tok.kind === "punct" && NEXT_LINE_CONTINUATION.has(tok.value);
                        if (!prevCont && !nextCont) {
                            break;
                        }
                    }
                }
            }
            if (tok.kind === "punct") {
                if (tok.value === "(")
                    paren++;
                else if (tok.value === ")" && paren > 0)
                    paren--;
                else if (tok.value === "[")
                    bracket++;
                else if (tok.value === "]" && bracket > 0)
                    bracket--;
                else if (tok.value === "{")
                    brace++;
                else if (tok.value === "}") {
                    if (brace === 0)
                        break;
                    brace--;
                }
            }
            advance();
        }
        const endTok = prev();
        return source.slice(exprStart, endTok.end).trim();
    }
    /**
     * Capture a JS expression inside delimited `(...)` stopping at `,`, `)`, or optional identifier keyword at depth 0.
     */
    function readDelimitedExpression(stopAtComma = true, stopAtIdent) {
        const startTok = peek();
        let paren = 0;
        let bracket = 0;
        let brace = 0;
        const exprStart = startTok.start;
        while (!check("eof")) {
            const tok = peek();
            if (paren === 0 && bracket === 0 && brace === 0) {
                if (tok.kind === "punct" && (tok.value === ")" || (stopAtComma && tok.value === ","))) {
                    break;
                }
                if (stopAtIdent && tok.kind === "ident" && tok.value === stopAtIdent) {
                    break;
                }
            }
            if (tok.kind === "punct") {
                if (tok.value === "(")
                    paren++;
                else if (tok.value === ")" && paren > 0)
                    paren--;
                else if (tok.value === "[")
                    bracket++;
                else if (tok.value === "]" && bracket > 0)
                    bracket--;
                else if (tok.value === "{")
                    brace++;
                else if (tok.value === "}" && brace > 0)
                    brace--;
            }
            advance();
        }
        if (peek().start === exprStart) {
            throw new ParseError(file, startTok.line, startTok.col, "Expected expression");
        }
        return source.slice(exprStart, prev().end).trim();
    }
    /**
     * Capture the raw text inside `{ ... }` (balanced braces), consuming the closing `}`.
     */
    function readRawBraceBlock() {
        const openTok = expect("punct", "{");
        const contentStart = openTok.end;
        let depth = 1;
        while (!check("eof") && depth > 0) {
            const tok = advance();
            if (tok.kind === "punct" && tok.value === "{")
                depth++;
            else if (tok.kind === "punct" && tok.value === "}") {
                depth--;
                if (depth === 0) {
                    return source.slice(contentStart, tok.start);
                }
            }
        }
        throw new ParseError(file, openTok.line, openTok.col, "Unterminated '{' block");
    }
    function parseProgram() {
        const imports = [];
        const types = [];
        const stores = [];
        const components = [];
        while (!check("eof")) {
            if (check("ident", "import")) {
                imports.push(parseImport());
            }
            else if (check("ident", "type") || check("ident", "interface")) {
                types.push(parseTypeAlias());
            }
            else if (check("ident", "store")) {
                stores.push(parseStore());
            }
            else if (check("ident", "island") || check("ident", "component")) {
                components.push(parseComponent());
            }
            else {
                const tok = peek();
                throw new ParseError(file, tok.line, tok.col, `Expected 'import', 'type', 'interface', 'store', or 'component', got '${tok.value || tok.kind}'`);
            }
        }
        return { file, imports, types, stores, components };
    }
    function parseTypeAlias() {
        const startTok = advance(); // 'type' or 'interface'
        const nameTok = expect("ident", undefined, "Expected type name");
        if (startTok.value === "type") {
            expect("punct", "=", "Expected '=' in type alias");
        }
        const fields = [];
        const rawStart = peek().start;
        if (match("punct", "{")) {
            while (!check("punct", "}") && !check("eof")) {
                const fieldTok = expect("ident", undefined, "Expected field name");
                expect("punct", ":", "Expected ':' after field name");
                const fieldType = readFieldTypeAnnotation();
                fields.push({ name: fieldTok.value, typeName: fieldType });
                match("punct", ",") || match("punct", ";");
            }
            const endTok = expect("punct", "}", "Expected '}' to close type definition");
            const rawType = source.slice(rawStart, endTok.end).trim();
            consumeOptionalSemi();
            return { name: nameTok.value, fields, rawType, span: spanFrom(startTok, endTok) };
        }
        const rawType = readDeclarationExpression();
        consumeOptionalSemi();
        return { name: nameTok.value, fields, rawType, span: spanFrom(startTok) };
    }
    function readFieldTypeAnnotation() {
        const startTok = peek();
        let angle = 0;
        let paren = 0;
        let bracket = 0;
        const typeStart = startTok.start;
        while (!check("eof")) {
            const tok = peek();
            if (angle === 0 && paren === 0 && bracket === 0) {
                if (tok.kind === "punct" && (tok.value === "," || tok.value === ";" || tok.value === "}")) {
                    break;
                }
                if (pos > 0 && tok.line > prev().line && tok.kind === "ident") {
                    break;
                }
            }
            if (tok.kind === "punct") {
                if (tok.value === "<")
                    angle++;
                else if (tok.value === ">" && angle > 0)
                    angle--;
                else if (tok.value === "(")
                    paren++;
                else if (tok.value === ")" && paren > 0)
                    paren--;
                else if (tok.value === "[")
                    bracket++;
                else if (tok.value === "]" && bracket > 0)
                    bracket--;
            }
            advance();
        }
        if (peek().start === typeStart) {
            throw new ParseError(file, startTok.line, startTok.col, "Expected field type");
        }
        return source.slice(typeStart, prev().end).trim();
    }
    function parseStore() {
        const startTok = expect("ident", "store");
        const nameTok = expect("ident", undefined, "Expected store name");
        expect("punct", "{", `Expected '{' to open store '${nameTok.value}'`);
        const states = [];
        const deriveds = [];
        const resources = [];
        const functions = [];
        while (!check("punct", "}") && !check("eof")) {
            if (check("ident", "state")) {
                states.push(parseStateDecl());
            }
            else if (check("ident", "derived")) {
                deriveds.push(parseDerivedDecl());
            }
            else if (check("ident", "resource")) {
                resources.push(parseResourceDecl());
            }
            else if (check("ident", "fn")) {
                functions.push(parseFnDecl());
            }
            else {
                const tok = peek();
                throw new ParseError(file, tok.line, tok.col, `Unexpected '${tok.value || tok.kind}' inside store '${nameTok.value}'`);
            }
        }
        const endTok = expect("punct", "}", `Expected '}' to close store '${nameTok.value}'`);
        return {
            name: nameTok.value,
            states,
            deriveds,
            resources,
            functions,
            span: spanFrom(startTok, endTok),
        };
    }
    function parseImport() {
        const startTok = expect("ident", "import");
        let defaultName = null;
        let namespaceName = null;
        const named = [];
        if (match("punct", "*")) {
            expect("ident", "as", "Expected 'as' after '*' in import");
            namespaceName = expect("ident", undefined, "Expected namespace alias").value;
        }
        else if (match("punct", "{")) {
            while (!check("punct", "}") && !check("eof")) {
                const impTok = expect("ident", undefined, "Expected imported identifier");
                let local = impTok.value;
                if (match("ident", "as")) {
                    local = expect("ident", undefined, "Expected alias after 'as'").value;
                }
                named.push({ imported: impTok.value, local });
                if (!match("punct", ","))
                    break;
            }
            expect("punct", "}", "Expected '}' after named imports");
        }
        else {
            defaultName = expect("ident", undefined, "Expected import name").value;
            if (match("punct", ",") && match("punct", "{")) {
                while (!check("punct", "}") && !check("eof")) {
                    const impTok = expect("ident", undefined, "Expected imported identifier");
                    let local = impTok.value;
                    if (match("ident", "as")) {
                        local = expect("ident", undefined, "Expected alias after 'as'").value;
                    }
                    named.push({ imported: impTok.value, local });
                    if (!match("punct", ","))
                        break;
                }
                expect("punct", "}", "Expected '}' after named imports");
            }
        }
        expect("ident", "from", "Expected 'from' in import declaration");
        const sourceTok = expect("string", undefined, "Expected module path string");
        consumeOptionalSemi();
        const kind = sourceTok.value.endsWith(".hp") ? "hp" : "js";
        const primaryName = defaultName ?? namespaceName ?? named[0]?.local ?? "";
        return {
            kind,
            defaultName,
            namespaceName,
            named,
            name: primaryName,
            source: sourceTok.value,
            span: spanFrom(startTok),
        };
    }
    function parseComponent() {
        const startTok = peek();
        const isIsland = match("ident", "island");
        expect("ident", "component", "Expected 'component'");
        const nameTok = expect("ident", undefined, "Expected component name");
        const props = [];
        if (match("punct", "(")) {
            while (!check("punct", ")") && !check("eof")) {
                const pTok = expect("ident", undefined, "Expected prop parameter name");
                const typeAnnotation = readOptionalTypeAnnotation();
                let defaultExpr = null;
                if (match("punct", "=")) {
                    defaultExpr = readDelimitedExpression(true);
                }
                props.push({
                    name: pTok.value,
                    typeAnnotation,
                    defaultExpr,
                    span: spanFrom(pTok),
                });
                if (!match("punct", ","))
                    break;
            }
            expect("punct", ")", "Expected ')' after component props");
        }
        expect("punct", "{", "Expected '{' to open component body");
        const states = [];
        const deriveds = [];
        const resources = [];
        const effects = [];
        const lifecycles = [];
        const functions = [];
        const styles = [];
        let view = null;
        while (!check("punct", "}") && !check("eof")) {
            if (check("ident", "state")) {
                states.push(parseStateDecl());
            }
            else if (check("ident", "derived")) {
                deriveds.push(parseDerivedDecl());
            }
            else if (check("ident", "resource")) {
                resources.push(parseResourceDecl());
            }
            else if (check("ident", "effect")) {
                effects.push(parseEffectDecl());
            }
            else if (check("ident", "onMount")) {
                const startTok = advance();
                lifecycles.push({ kind: "mount", bodyCode: readRawBraceBlock(), span: spanFrom(startTok) });
            }
            else if (check("ident", "onDestroy")) {
                const startTok = advance();
                lifecycles.push({ kind: "destroy", bodyCode: readRawBraceBlock(), span: spanFrom(startTok) });
            }
            else if (check("ident", "fn")) {
                functions.push(parseFnDecl());
            }
            else if (check("ident", "style")) {
                styles.push(parseStyleBlock());
            }
            else if (check("ident", "view")) {
                if (view !== null) {
                    const tok = peek();
                    throw new ParseError(file, tok.line, tok.col, "Component cannot declare multiple 'view' blocks");
                }
                view = parseViewBlock();
            }
            else {
                const tok = peek();
                throw new ParseError(file, tok.line, tok.col, `Unexpected '${tok.value || tok.kind}' inside component '${nameTok.value}'`);
            }
        }
        const endTok = expect("punct", "}", `Expected '}' to close component '${nameTok.value}'`);
        return {
            name: nameTok.value,
            isIsland,
            props,
            states,
            deriveds,
            resources,
            effects,
            lifecycles,
            functions,
            styles,
            view,
            span: spanFrom(startTok, endTok),
        };
    }
    function parseStateDecl() {
        const startTok = expect("ident", "state");
        const nameTok = expect("ident", undefined, "Expected state variable name");
        const typeAnnotation = readOptionalTypeAnnotation();
        expect("punct", "=", "Expected '=' in state declaration");
        const initExpr = readDeclarationExpression();
        consumeOptionalSemi();
        return { name: nameTok.value, typeAnnotation, initExpr, span: spanFrom(startTok) };
    }
    function parseDerivedDecl() {
        const startTok = expect("ident", "derived");
        const nameTok = expect("ident", undefined, "Expected derived variable name");
        const typeAnnotation = readOptionalTypeAnnotation();
        expect("punct", "=", "Expected '=' in derived declaration");
        const expr = readDeclarationExpression();
        consumeOptionalSemi();
        return { name: nameTok.value, typeAnnotation, expr, span: spanFrom(startTok) };
    }
    function parseResourceDecl() {
        const startTok = expect("ident", "resource");
        const nameTok = expect("ident", undefined, "Expected resource variable name");
        expect("punct", "=", "Expected '=' in resource declaration");
        const fetcherExpr = readDeclarationExpression();
        consumeOptionalSemi();
        return { name: nameTok.value, fetcherExpr, span: spanFrom(startTok) };
    }
    function parseEffectDecl() {
        const startTok = expect("ident", "effect");
        const bodyCode = readRawBraceBlock();
        return { bodyCode, span: spanFrom(startTok) };
    }
    function parseFnDecl() {
        const startTok = expect("ident", "fn");
        const nameTok = expect("ident", undefined, "Expected function name");
        expect("punct", "(", "Expected '(' after function name");
        const params = [];
        const paramTypes = [];
        while (!check("punct", ")") && !check("eof")) {
            const paramTok = expect("ident", undefined, "Expected parameter name");
            params.push(paramTok.value);
            paramTypes.push(readOptionalTypeAnnotation());
            if (!match("punct", ","))
                break;
        }
        expect("punct", ")", "Expected ')' after function parameters");
        const returnType = readOptionalTypeAnnotation();
        const bodyCode = readRawBraceBlock();
        return {
            name: nameTok.value,
            params,
            paramTypes,
            returnType,
            bodyCode,
            span: spanFrom(startTok),
        };
    }
    function parseStyleBlock() {
        const startTok = expect("ident", "style");
        const rawCss = readRawBraceBlock();
        return { rawCss, span: spanFrom(startTok) };
    }
    function parseViewBlock() {
        expect("ident", "view");
        expect("punct", "{", "Expected '{' after 'view'");
        const nodes = parseViewChildren();
        expect("punct", "}", "Expected '}' to close 'view'");
        return nodes;
    }
    function parseViewChildren() {
        const nodes = [];
        while (!check("punct", "}") && !check("eof")) {
            nodes.push(parseViewNode());
        }
        return nodes;
    }
    function parseViewNode() {
        const tok = peek();
        if (tok.kind === "string") {
            advance();
            consumeOptionalSemi();
            return {
                kind: "text",
                parts: parseInterpolatedText(tok.value, file, tok.line, tok.col),
                span: spanFrom(tok, tok),
            };
        }
        if (tok.kind === "ident" && tok.value === "if") {
            return parseIfNode();
        }
        if (tok.kind === "ident" && tok.value === "for") {
            return parseForNode();
        }
        if (tok.kind === "ident" && tok.value === "slot") {
            return parseSlotNode();
        }
        if (tok.kind === "ident" && tok.value === "router") {
            return parseRouterNode();
        }
        if (tok.kind === "ident" && tok.value === "await") {
            return parseAwaitNode();
        }
        if (tok.kind === "ident") {
            return parseElementNode();
        }
        throw new ParseError(file, tok.line, tok.col, `Unexpected token '${tok.value || tok.kind}' inside view`);
    }
    function parseSlotNode() {
        const startTok = expect("ident", "slot");
        if (match("punct", "{")) {
            expect("punct", "}", "Expected '}' to close slot");
        }
        else if (match("punct", "(")) {
            expect("punct", ")", "Expected ')' to close slot");
        }
        consumeOptionalSemi();
        return { kind: "slot", span: spanFrom(startTok) };
    }
    function parseRouterNode() {
        const startTok = expect("ident", "router");
        expect("punct", "{", "Expected '{' after 'router'");
        const routes = [];
        while (!check("punct", "}") && !check("eof")) {
            if (check("ident", "route")) {
                const rTok = advance();
                const pathTok = expect("string", undefined, "Expected route path string");
                let paramsVar = null;
                if (match("punct", "(")) {
                    paramsVar = expect("ident", undefined, "Expected params variable name").value;
                    expect("punct", ")", "Expected ')' after route params variable");
                }
                expect("punct", "{", "Expected '{' for route body");
                const children = parseViewChildren();
                const endTok = expect("punct", "}", "Expected '}' to close route");
                routes.push({
                    path: pathTok.value,
                    paramsVar,
                    children,
                    span: spanFrom(rTok, endTok),
                });
            }
            else if (check("ident", "fallback")) {
                const fTok = advance();
                expect("punct", "{", "Expected '{' for fallback body");
                const children = parseViewChildren();
                const endTok = expect("punct", "}", "Expected '}' to close fallback");
                routes.push({
                    path: null,
                    paramsVar: null,
                    children,
                    span: spanFrom(fTok, endTok),
                });
            }
            else {
                const tok = peek();
                throw new ParseError(file, tok.line, tok.col, `Expected 'route' or 'fallback' inside router, got '${tok.value || tok.kind}'`);
            }
        }
        const endTok = expect("punct", "}", "Expected '}' to close router");
        return { kind: "router", routes, span: spanFrom(startTok, endTok) };
    }
    function parseAwaitNode() {
        const startTok = expect("ident", "await");
        expect("punct", "(", "Expected '(' after 'await'");
        const expr = readDelimitedExpression(false);
        expect("punct", ")", "Expected ')' after await expression");
        expect("punct", "{", "Expected '{' after await(...)");
        let pending = null;
        let thenVar = null;
        let thenBody = null;
        let errorVar = null;
        let errorBody = null;
        while (!check("punct", "}") && !check("eof")) {
            if (match("ident", "pending")) {
                expect("punct", "{", "Expected '{' for pending block");
                pending = parseViewChildren();
                expect("punct", "}", "Expected '}' to close pending block");
            }
            else if (match("ident", "then")) {
                if (match("punct", "(")) {
                    thenVar = expect("ident", undefined, "Expected data variable name in then(...)").value;
                    expect("punct", ")", "Expected ')' after then variable");
                }
                expect("punct", "{", "Expected '{' for then block");
                thenBody = parseViewChildren();
                expect("punct", "}", "Expected '}' to close then block");
            }
            else if (match("ident", "error")) {
                if (match("punct", "(")) {
                    errorVar = expect("ident", undefined, "Expected error variable name in error(...)").value;
                    expect("punct", ")", "Expected ')' after error variable");
                }
                expect("punct", "{", "Expected '{' for error block");
                errorBody = parseViewChildren();
                expect("punct", "}", "Expected '}' to close error block");
            }
            else {
                const tok = peek();
                throw new ParseError(file, tok.line, tok.col, `Expected 'pending', 'then', or 'error' inside await, got '${tok.value || tok.kind}'`);
            }
        }
        const endTok = expect("punct", "}", "Expected '}' to close await block");
        return {
            kind: "await",
            expr,
            pending,
            thenVar,
            thenBody,
            errorVar,
            errorBody,
            span: spanFrom(startTok, endTok),
        };
    }
    function parseIfNode() {
        const startTok = expect("ident", "if");
        const branches = [];
        expect("punct", "(", "Expected '(' after 'if'");
        const firstCond = readDelimitedExpression(false);
        expect("punct", ")", "Expected ')' after if condition");
        expect("punct", "{", "Expected '{' for if body");
        const firstChildren = parseViewChildren();
        const firstEnd = expect("punct", "}", "Expected '}' to close if body");
        branches.push({
            condition: firstCond,
            children: firstChildren,
            span: spanFrom(startTok, firstEnd),
        });
        while (match("ident", "else")) {
            const elseTok = prev();
            if (match("ident", "if")) {
                expect("punct", "(", "Expected '(' after 'else if'");
                const cond = readDelimitedExpression(false);
                expect("punct", ")", "Expected ')' after else if condition");
                expect("punct", "{", "Expected '{' for else if body");
                const children = parseViewChildren();
                const end = expect("punct", "}", "Expected '}' to close else if body");
                branches.push({ condition: cond, children, span: spanFrom(elseTok, end) });
            }
            else {
                expect("punct", "{", "Expected '{' for else body");
                const children = parseViewChildren();
                const end = expect("punct", "}", "Expected '}' to close else body");
                branches.push({ condition: null, children, span: spanFrom(elseTok, end) });
                break;
            }
        }
        return { kind: "if", branches, span: spanFrom(startTok) };
    }
    function parseForNode() {
        const startTok = expect("ident", "for");
        expect("punct", "(", "Expected '(' after 'for'");
        const itemTok = expect("ident", undefined, "Expected loop item variable");
        let indexVar = null;
        if (match("punct", ",")) {
            const idxTok = expect("ident", undefined, "Expected loop index variable");
            indexVar = idxTok.value;
        }
        expect("ident", "in", "Expected 'in' in for loop");
        const iterableExpr = readDelimitedExpression(false, "by");
        let keyExpr = null;
        if (match("ident", "by")) {
            keyExpr = readDelimitedExpression(false);
        }
        expect("punct", ")", "Expected ')' after for header");
        expect("punct", "{", "Expected '{' for loop body");
        const children = parseViewChildren();
        const endTok = expect("punct", "}", "Expected '}' to close for loop");
        return {
            kind: "for",
            itemVar: itemTok.value,
            indexVar,
            iterableExpr,
            keyExpr,
            children,
            span: spanFrom(startTok, endTok),
        };
    }
    function parseCssNameSegment() {
        const first = expect("ident", undefined, "Expected class or id name");
        let name = first.value;
        // Allow hyphenated names like .nav-bar or #hero-box without intervening spaces
        while (peek().kind === "punct" &&
            peek().value === "-" &&
            peek().start === prev().end &&
            peek(1).kind === "ident" &&
            peek(1).start === peek().end) {
            advance(); // '-'
            name += "-" + advance().value;
        }
        return name;
    }
    function parseAttrKey() {
        const startTok = expect("ident", undefined, "Expected attribute name");
        let full = startTok.value;
        while (peek().kind === "punct" &&
            peek().value === "-" &&
            peek().start === prev().end &&
            peek(1).kind === "ident" &&
            peek(1).start === peek().end) {
            advance();
            full += "-" + advance().value;
        }
        if (match("punct", ":")) {
            const suffixTok = expect("ident", undefined, `Expected directive name after '${full}:'`);
            let suffix = suffixTok.value;
            while (peek().kind === "punct" &&
                peek().value === "-" &&
                peek().start === prev().end &&
                peek(1).kind === "ident" &&
                peek(1).start === peek().end) {
                advance();
                suffix += "-" + advance().value;
            }
            if (full === "on") {
                return { kind: "event", name: suffix, span: spanFrom(startTok) };
            }
            if (full === "bind") {
                return { kind: "bind", name: suffix, span: spanFrom(startTok) };
            }
            if (full === "transition") {
                return { kind: "transition", name: suffix, span: spanFrom(startTok) };
            }
            if (full === "class") {
                return { kind: "class", name: suffix, span: spanFrom(startTok) };
            }
            if (full === "style") {
                return { kind: "style", name: suffix, span: spanFrom(startTok) };
            }
            return { kind: "attr", name: `${full}:${suffix}`, span: spanFrom(startTok) };
        }
        return { kind: "attr", name: full, span: spanFrom(startTok) };
    }
    function parseElementNode() {
        const tagTok = expect("ident");
        const tag = tagTok.value;
        const isComponent = /^[A-Z]/.test(tag);
        const classes = [];
        let id = null;
        // Parse attached .class and #id shorthands (adjacent, e.g. div.card#hero)
        while (peek().kind === "punct" && (peek().value === "." || peek().value === "#")) {
            const sigil = advance().value;
            const seg = parseCssNameSegment();
            if (sigil === ".") {
                classes.push(seg);
            }
            else {
                id = seg;
            }
        }
        const attrs = [];
        if (match("punct", "(")) {
            while (!check("punct", ")") && !check("eof")) {
                const key = parseAttrKey();
                let valueExpr = null;
                if (match("punct", "=")) {
                    valueExpr = readDelimitedExpression(true);
                }
                attrs.push({
                    kind: key.kind,
                    name: key.name,
                    valueExpr,
                    span: key.span,
                });
                if (!match("punct", ","))
                    break;
            }
            expect("punct", ")", `Expected ')' after attributes on '${tag}'`);
        }
        let children = [];
        if (match("punct", "{")) {
            children = parseViewChildren();
            expect("punct", "}", `Expected '}' to close '${tag}'`);
        }
        else {
            consumeOptionalSemi();
        }
        return {
            kind: "element",
            tag,
            classes,
            id,
            attrs,
            children,
            isComponent,
            span: spanFrom(tagTok),
        };
    }
    return parseProgram();
}
/**
 * Splits a string literal into literal text and `{expr}` interpolation parts.
 */
export function parseInterpolatedText(text, file = "<input>", line = 1, col = 1) {
    const parts = [];
    let buf = "";
    let i = 0;
    while (i < text.length) {
        const ch = text[i];
        if (ch === "\\" && (text[i + 1] === "{" || text[i + 1] === "}")) {
            buf += text[i + 1];
            i += 2;
            continue;
        }
        if (ch === "{") {
            if (buf.length > 0) {
                parts.push({ kind: "literal", value: buf });
                buf = "";
            }
            let depth = 1;
            let j = i + 1;
            let quote = null;
            while (j < text.length && depth > 0) {
                const c = text[j];
                if (quote) {
                    if (c === quote && text[j - 1] !== "\\")
                        quote = null;
                    j++;
                    continue;
                }
                if (c === '"' || c === "'" || c === "`") {
                    quote = c;
                    j++;
                    continue;
                }
                if (c === "{")
                    depth++;
                else if (c === "}")
                    depth--;
                j++;
            }
            if (depth !== 0) {
                throw new ParseError(file, line, col, "Unterminated '{...}' interpolation in string");
            }
            const expr = text.slice(i + 1, j - 1).trim();
            if (!expr) {
                throw new ParseError(file, line, col, "Empty '{}' interpolation in string");
            }
            parts.push({ kind: "expr", expr });
            i = j;
            continue;
        }
        buf += ch;
        i++;
    }
    if (buf.length > 0 || parts.length === 0) {
        parts.push({ kind: "literal", value: buf });
    }
    return parts;
}
//# sourceMappingURL=parser.js.map