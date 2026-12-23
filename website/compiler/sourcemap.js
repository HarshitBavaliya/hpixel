const BASE64_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
function encodeVlq(value) {
    let vlq = value < 0 ? (-value << 1) + 1 : value << 1;
    let encoded = "";
    do {
        let digit = vlq & 0x1f;
        vlq >>>= 5;
        if (vlq > 0)
            digit |= 0x20;
        encoded += BASE64_CHARS[digit];
    } while (vlq > 0);
    return encoded;
}
export class SourceMapBuilder {
    sources = [];
    sourceIndex = new Map();
    sourcesContent = [];
    mappings = [];
    addSource(file, content) {
        const existing = this.sourceIndex.get(file);
        if (existing !== undefined)
            return existing;
        const idx = this.sources.length;
        this.sources.push(file);
        this.sourcesContent.push(content);
        this.sourceIndex.set(file, idx);
        return idx;
    }
    addMapping(mapping) {
        this.mappings.push(mapping);
    }
    toJSON(generatedFileName) {
        const sorted = [...this.mappings].sort((a, b) => a.generatedLine !== b.generatedLine
            ? a.generatedLine - b.generatedLine
            : a.generatedColumn - b.generatedColumn);
        const maxGenLine = sorted.reduce((m, x) => Math.max(m, x.generatedLine), 0);
        const lines = Array.from({ length: maxGenLine + 1 }, () => []);
        let prevSourceIdx = 0;
        let prevSrcLine = 0;
        let prevSrcCol = 0;
        for (let lineIdx = 0; lineIdx <= maxGenLine; lineIdx++) {
            let prevGenCol = 0;
            const lineMappings = sorted.filter((m) => m.generatedLine === lineIdx);
            for (const m of lineMappings) {
                const srcIdx = this.sourceIndex.get(m.sourceFile) ?? 0;
                const segment = encodeVlq(m.generatedColumn - prevGenCol) +
                    encodeVlq(srcIdx - prevSourceIdx) +
                    encodeVlq(m.sourceLine - prevSrcLine) +
                    encodeVlq(m.sourceColumn - prevSrcCol);
                lines[lineIdx].push(segment);
                prevGenCol = m.generatedColumn;
                prevSourceIdx = srcIdx;
                prevSrcLine = m.sourceLine;
                prevSrcCol = m.sourceColumn;
            }
        }
        return {
            version: 3,
            file: generatedFileName,
            sources: this.sources,
            sourcesContent: this.sourcesContent,
            names: [],
            mappings: lines.map((segs) => segs.join(",")).join(";"),
        };
    }
}
//# sourceMappingURL=sourcemap.js.map