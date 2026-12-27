var CommentParser = (function (exports) {
    'use strict';

    /** @deprecated */
    exports.Markers = void 0;
    (function (Markers) {
        Markers["start"] = "/**";
        Markers["nostart"] = "/***";
        Markers["delim"] = "*";
        Markers["end"] = "*/";
    })(exports.Markers || (exports.Markers = {}));

    function isSpace(source) {
        return /^\s+$/.test(source);
    }
    function splitCR(source) {
        const matches = source.match(/\r+$/);
        return matches == null
            ? ['', source]
            : [source.slice(-matches[0].length), source.slice(0, -matches[0].length)];
    }
    function splitSpace(source) {
        const matches = source.match(/^\s+/);
        return matches == null
            ? ['', source]
            : [source.slice(0, matches[0].length), source.slice(matches[0].length)];
    }
    function splitLines(source) {
        return source.split(/\n/);
    }
    function seedBlock(block = {}) {
        return Object.assign({ description: '', tags: [], source: [], problems: [] }, block);
    }
    function seedSpec(spec = {}) {
        return Object.assign({ tag: '', name: '', type: '', optional: false, description: '', problems: [], source: [] }, spec);
    }
    function seedTokens(tokens = {}) {
        return Object.assign({ start: '', delimiter: '', postDelimiter: '', tag: '', postTag: '', name: '', postName: '', type: '', postType: '', description: '', end: '', lineEnd: '' }, tokens);
    }
    /**
     * Assures Block.tags[].source contains references to the Block.source items,
     * using Block.source as a source of truth. This is a counterpart of rewireSpecs
     *
     * Lines added to Block.source go to the tag they follow. Lines removed from it are
     * removed from the tags too, and so are the tags having no lines left
     * @param block parsed coments block
     */
    function rewireSource(block) {
        const owners = new Map();
        const sources = new Map();
        for (const spec of block.tags) {
            sources.set(spec, []);
            for (const line of spec.source)
                owners.set(line.number, spec);
        }
        const seen = new Set();
        let current;
        for (const line of block.source) {
            const owner = owners.get(line.number);
            // an added line may repeat the number of the existing one
            const isKnown = !seen.has(line.number) || line.tokens.tag !== '';
            seen.add(line.number);
            if (owner !== undefined && isKnown) {
                current = owner;
            }
            else if (line.tokens.tag !== '') {
                // a new tag, there is no Spec for it
                current = undefined;
            }
            if (current !== undefined)
                sources.get(current).push(line);
        }
        block.tags = block.tags.filter((spec) => {
            const hadLines = spec.source.length > 0;
            spec.source = sources.get(spec);
            return !hadLines || spec.source.length > 0;
        });
        return block;
    }
    /**
     * Assures Block.source contains references to the Block.tags[].source items,
     * using Block.tags[].source as a source of truth. This is a counterpart of rewireSource
     *
     * Lines added to or removed from the tags are added to or removed from Block.source.
     * The opening and closing markers always stay in place
     * @param block parsed coments block
     */
    function rewireSpecs(block) {
        const lines = block.tags.reduce((acc, spec) => acc.concat(spec.source), []);
        const numbers = new Set(lines.map((line) => line.number));
        // everything starting from the first tag belongs to the tags
        let start = block.source.findIndex(({ tokens }) => tokens.tag !== '');
        if (start === -1)
            start = block.source.findIndex((line) => numbers.has(line.number));
        if (start === -1) {
            if (lines.length === 0)
                return block;
            // no tags in the source yet, add them right before the closing line
            start = block.source.length;
            if (start > 0 && !hasContent(block.source[start - 1]))
                start--;
        }
        const tail = block.source.slice(start);
        const isSameLines = tail.length === lines.length &&
            tail.every((line, i) => line.number === lines[i].number);
        block.source = block.source
            .slice(0, start)
            .concat(isSameLines ? lines : wrapLines(block.source, start, lines));
        return block;
    }
    const hasContent = ({ tokens }) => tokens.tag + tokens.type + tokens.name + tokens.description !== '';
    // keeps the opening and closing markers of the original source around the changed lines
    function wrapLines(source, start, lines) {
        if (source.length === 0)
            return lines;
        const first = source[0];
        const last = source[source.length - 1];
        const { end, lineEnd } = last.tokens;
        // the closing line goes last, whatever tag it came with
        const closing = lines.find((line) => line.tokens.end !== '') || last;
        const body = lines.filter((line) => line !== closing || hasContent(line));
        // the opening line was holding a tag which is gone
        if (start === 0 && !lines.some((line) => line.number === first.number)) {
            const { start, delimiter } = first.tokens;
            body.unshift(Object.assign(Object.assign({}, first), { tokens: seedTokens({ start, delimiter, lineEnd: first.tokens.lineEnd }) }));
        }
        if (end === '')
            return body;
        if (!hasContent(closing) && closing !== first)
            return body.concat(closing);
        if (body[body.length - 1] === closing)
            return body;
        // the closing marker shares the line with the content, move it to its own line
        if (lines.includes(closing) || source.indexOf(closing) < start)
            closing.tokens.end = '';
        const indent = first.tokens.start + ' ';
        return body.concat({
            number: last.number,
            source: indent + end,
            tokens: seedTokens({ start: indent, end, lineEnd }),
        });
    }

    const reTag = /^@[^\s/]+(?=\s|$)/;
    /**
     * Creates configured `Parser`
     * @param {Partial<Options>} options
     */
    function getParser$3({ fence = '```', } = {}) {
        const fencer = getFencer(fence);
        const toggleFence = (source, isFenced) => fencer(source) ? !isFenced : isFenced;
        return function parseBlock(source) {
            // start with description section
            const sections = [[]];
            let isFenced = false;
            for (const line of source) {
                if (reTag.test(line.tokens.description) && !isFenced) {
                    sections.push([line]);
                }
                else {
                    sections[sections.length - 1].push(line);
                }
                isFenced = toggleFence(line.tokens.description, isFenced);
            }
            return sections;
        };
    }
    function getFencer(fence) {
        if (typeof fence === 'string')
            return (source) => source.split(fence).length % 2 === 0;
        return fence;
    }

    // end marker overlaps the start marker, e.g. "/**/" is an empty plain comment
    const isEmptyComment = (source, markers) => {
        if (markers.start.includes(markers.end))
            return false;
        const end = source.indexOf(markers.end, 1);
        return end !== -1 && end < markers.start.length;
    };
    function getParser$2({ startLine = 0, markers = exports.Markers, } = {}) {
        let block = null;
        let num = startLine;
        // if the end marker may be a part of the start one, there is no way to tell if it closes
        // the block or belongs to the text, so it has to be the last thing in the line
        const isEndAmbiguous = markers.start.includes(markers.end);
        function parseSource(source) {
            let rest = source;
            const tokens = seedTokens();
            [tokens.lineEnd, rest] = splitCR(rest);
            [tokens.start, rest] = splitSpace(rest);
            if (block === null &&
                rest.startsWith(markers.start) &&
                !rest.startsWith(markers.nostart) &&
                !isEmptyComment(rest, markers)) {
                block = [];
                tokens.delimiter = rest.slice(0, markers.start.length);
                rest = rest.slice(markers.start.length);
                [tokens.postDelimiter, rest] = splitSpace(rest);
            }
            if (block === null) {
                num++;
                return null;
            }
            if (!isEndAmbiguous) {
                const end = rest.indexOf(markers.end);
                const after = end === -1 ? '' : rest.slice(end + markers.end.length);
                // leave out everything following the block
                if (after.trim() !== '') {
                    rest = rest.slice(0, -after.length);
                    source = source.slice(0, -(after + tokens.lineEnd).length);
                    tokens.lineEnd = '';
                }
            }
            const isClosed = rest.trimEnd().endsWith(markers.end);
            if (tokens.delimiter === '' &&
                rest.startsWith(markers.delim) &&
                !rest.startsWith(markers.end)) {
                tokens.delimiter = markers.delim;
                rest = rest.slice(markers.delim.length);
                [tokens.postDelimiter, rest] = splitSpace(rest);
            }
            if (isClosed) {
                const trimmed = rest.trimEnd();
                tokens.end = rest.slice(trimmed.length - markers.end.length);
                rest = trimmed.slice(0, -markers.end.length);
            }
            tokens.description = rest;
            block.push({ number: num, source, tokens });
            num++;
            if (isClosed) {
                const result = block.slice();
                block = null;
                return result;
            }
            return null;
        }
        parseSource.remainder = (source) => {
            num--;
            return parseSource(source);
        };
        return parseSource;
    }

    function getParser$1({ tokenizers }) {
        return function parseSpec(source) {
            var _a;
            let spec = seedSpec({ source });
            for (const tokenize of tokenizers) {
                spec = tokenize(spec);
                if ((_a = spec.problems[spec.problems.length - 1]) === null || _a === void 0 ? void 0 : _a.critical)
                    break;
            }
            return spec;
        };
    }

    /**
     * Splits the `@prefix` from remaining `Spec.lines[].token.description` into the `tag` token,
     * and populates `spec.tag`
     */
    function tagTokenizer() {
        return (spec) => {
            const { tokens } = spec.source[0];
            const match = tokens.description.match(/\s*(@(\S+))(\s*)/);
            if (match === null) {
                spec.problems.push({
                    code: 'spec:tag:prefix',
                    message: 'tag should start with "@" symbol',
                    line: spec.source[0].number,
                    critical: true,
                });
                return spec;
            }
            if (match[1].includes('/')) {
                return spec;
            }
            tokens.tag = match[1];
            tokens.postTag = match[3];
            tokens.description = tokens.description.slice(match[0].length);
            spec.tag = match[2];
            return spec;
        };
    }

    /**
     * Sets splits remaining `Spec.lines[].tokens.description` into `type` and `description`
     * tokens and populates Spec.type`
     *
     * @param {Spacing} spacing tells how to deal with a whitespace
     * for type values going over multiple lines
     */
    function typeTokenizer(spacing = 'compact') {
        const join = getJoiner$1(spacing);
        return (spec) => {
            let curlies = 0;
            let lines = [];
            let descriptionBegun = false;
            let firstTypeIteration = true;
            for (const { tokens } of spec.source.values()) {
                let type = '';
                if (!descriptionBegun && tokens.description.trim()) {
                    descriptionBegun = true;
                }
                else if (!descriptionBegun) {
                    continue;
                }
                if (firstTypeIteration && tokens.description[0] !== '{')
                    return spec;
                firstTypeIteration = false;
                for (const ch of tokens.description) {
                    if (ch === '{')
                        curlies++;
                    if (ch === '}')
                        curlies--;
                    type += ch;
                    if (curlies === 0)
                        break;
                }
                lines.push([tokens, type]);
                if (curlies === 0)
                    break;
            }
            if (!descriptionBegun) {
                return spec;
            }
            if (curlies !== 0) {
                spec.problems.push({
                    code: 'spec:type:unpaired-curlies',
                    message: 'unpaired curlies',
                    line: spec.source[0].number,
                    critical: true,
                });
                return spec;
            }
            const parts = [];
            const offset = lines[0][0].postDelimiter.length;
            for (const [i, [tokens, type]] of lines.entries()) {
                tokens.type = type;
                if (i > 0) {
                    tokens.type = tokens.postDelimiter.slice(offset) + type;
                    tokens.postDelimiter = tokens.postDelimiter.slice(0, offset);
                }
                [tokens.postType, tokens.description] = splitSpace(tokens.description.slice(type.length));
                parts.push(tokens.type);
            }
            parts[0] = parts[0].slice(1);
            parts[parts.length - 1] = parts[parts.length - 1].slice(0, -1);
            spec.type = join(parts);
            return spec;
        };
    }
    const trim = (x) => x.trim();
    function getJoiner$1(spacing) {
        if (spacing === 'compact')
            return (t) => t.map(trim).join('');
        else if (spacing === 'preserve' || spacing === 'dedent')
            return (t) => t.join('\n');
        else
            return spacing;
    }

    const QUOTES = ['"', "'", '`'];
    // strip quoted text, then look for an "=" that is not part of
    // "==", "===", "!=", "!==", "<=", ">=" or "=>"
    const hasBareEqual = (s) => /(^|[^=!<>])=(?![=>])/.test(s.replace(/"[^"]*"|'[^']*'|`[^`]*`/g, ''));
    /**
     * Reads the name token: a non-space string or anything wrapped into brackets.
     * With `skipQuotes`, brackets inside quotes within the brackets are not counted.
     * Returns `undefined` if a quote is left open.
     */
    const scanName = (source, skipQuotes) => {
        let brackets = 0;
        let name = '';
        let quote;
        for (const ch of source) {
            if (brackets === 0 && isSpace(ch))
                break;
            if (quote !== undefined) {
                if (ch === quote)
                    quote = undefined;
            }
            else if (skipQuotes && brackets > 0 && QUOTES.includes(ch)) {
                quote = ch;
            }
            else if (ch === '[') {
                brackets++;
            }
            else if (ch === ']') {
                brackets--;
            }
            name += ch;
        }
        return quote === undefined ? { name, brackets } : undefined;
    };
    // quoted literal, e.g. '[' or `[`, followed by a space or the end of the line
    const QUOTED_NAME = /^(['`]).*?\1(?=\s|$)/;
    /**
     * Splits remaining `spec.lines[].tokens.description` into `name` and `descriptions` tokens,
     * and populates the `spec.name`
     */
    function nameTokenizer() {
        const typeEnd = (num, { tokens }, i) => tokens.type === '' ? num : i;
        return (spec) => {
            // look for the name starting in the line where {type} ends
            let finalTypeLine = spec.source.reduce(typeEnd, 0);
            let tokens;
            if (spec.type) {
                do {
                    ({ tokens } = spec.source[finalTypeLine]);
                    if (tokens.description.trim()) {
                        break;
                    }
                    finalTypeLine++;
                } while (spec.source[finalTypeLine]);
            }
            else {
                ({ tokens } = spec.source[finalTypeLine]);
            }
            const source = tokens.description.trimStart();
            const quotedGroups = source.split('"');
            // if it starts with quoted group, assume it is a literal
            if (quotedGroups.length > 1 &&
                quotedGroups[0] === '' &&
                quotedGroups.length % 2 === 1) {
                spec.name = quotedGroups[1];
                tokens.name = `"${quotedGroups[1]}"`;
                [tokens.postName, tokens.description] = splitSpace(source.slice(tokens.name.length));
                return spec;
            }
            let optional = false;
            let defaultValue;
            // if skipping quotes leaves brackets unbalanced (e.g. apostrophes), quotes are plain characters
            const quoted = scanName(source, true);
            const scanned = (quoted === null || quoted === void 0 ? void 0 : quoted.brackets) === 0 ? quoted : scanName(source, false);
            let name = scanned.name;
            if (scanned.brackets !== 0) {
                // brackets are plain characters if the name is a quoted literal
                const literal = source.match(QUOTED_NAME);
                if (literal)
                    name = literal[0];
                else {
                    spec.problems.push({
                        code: 'spec:name:unpaired-brackets',
                        message: 'unpaired brackets',
                        line: spec.source[0].number,
                        critical: true,
                    });
                    return spec;
                }
            }
            const nameToken = name;
            if (name[0] === '[' && name[name.length - 1] === ']') {
                optional = true;
                name = name.slice(1, -1);
                const parts = name.split('=');
                name = parts[0].trim();
                if (parts[1] !== undefined)
                    defaultValue = parts.slice(1).join('=').trim();
                if (name === '') {
                    spec.problems.push({
                        code: 'spec:name:empty-name',
                        message: 'empty name',
                        line: spec.source[0].number,
                        critical: true,
                    });
                    return spec;
                }
                if (defaultValue === '') {
                    spec.problems.push({
                        code: 'spec:name:empty-default',
                        message: 'empty default value',
                        line: spec.source[0].number,
                        critical: true,
                    });
                    return spec;
                }
                // has "=" outside of quotes, except for "=>" and comparisons
                if (defaultValue !== undefined && hasBareEqual(defaultValue)) {
                    spec.problems.push({
                        code: 'spec:name:invalid-default',
                        message: 'invalid default value syntax',
                        line: spec.source[0].number,
                        critical: true,
                    });
                    return spec;
                }
            }
            if (!optional) {
                const eqIndex = name.search(/=(?!>)/);
                if (eqIndex !== -1) {
                    const preEqual = name.slice(0, eqIndex).trim();
                    const postEqual = name.slice(eqIndex + 1).trim();
                    if (preEqual === '') {
                        spec.problems.push({
                            code: 'spec:name:empty-name',
                            message: 'empty name',
                            line: spec.source[0].number,
                            critical: true,
                        });
                        return spec;
                    }
                    if (postEqual === '') {
                        spec.problems.push({
                            code: 'spec:name:empty-default',
                            message: 'empty default value',
                            line: spec.source[0].number,
                            critical: true,
                        });
                        return spec;
                    }
                    // Only match with JS identifier (or dots) before "="
                    if (/^[\p{ID_Start}$_\.][\p{ID_Continue}$_\u200c\u200d\.]*=/u.test(name)) {
                        if (hasBareEqual(postEqual)) {
                            spec.problems.push({
                                code: 'spec:name:invalid-default',
                                message: 'invalid default value syntax',
                                line: spec.source[0].number,
                                critical: true,
                            });
                            return spec;
                        }
                        name = preEqual;
                        defaultValue = postEqual;
                    }
                }
            }
            spec.optional = optional;
            spec.name = name;
            tokens.name = nameToken;
            if (defaultValue !== undefined)
                spec.default = defaultValue;
            [tokens.postName, tokens.description] = splitSpace(source.slice(tokens.name.length));
            return spec;
        };
    }

    /**
     * Makes no changes to `spec.lines[].tokens` but joins them into `spec.description`
     * following given spacing srtategy
     * @param {Spacing} spacing tells how to handle the whitespace
     * @param {BlockMarkers} markers tells how to handle comment block delimitation
     */
    function descriptionTokenizer(spacing = 'compact', markers = exports.Markers) {
        const join = getJoiner(spacing);
        return (spec) => {
            spec.description = join(spec.source, markers);
            return spec;
        };
    }
    function getJoiner(spacing) {
        if (spacing === 'compact')
            return compactJoiner;
        if (spacing === 'preserve')
            return preserveJoiner;
        if (spacing === 'dedent')
            return dedentJoiner;
        return spacing;
    }
    function compactJoiner(lines, markers = exports.Markers) {
        return lines
            .map(({ tokens: { description } }) => description.trim())
            .filter((description) => description !== '')
            .join(' ');
    }
    const lineNo = (num, { tokens }, i) => tokens.type === '' ? num : i;
    const getDescription = ({ tokens }) => (tokens.delimiter === '' ? tokens.start : tokens.postDelimiter.slice(1)) +
        tokens.description;
    // lines holding the description, with no empty opening and closing ones
    function getDescriptionLines(lines, markers) {
        if (lines.length === 0)
            return lines;
        // skip the opening line with no description
        if (lines[0].tokens.description === '' &&
            lines[0].tokens.delimiter === markers.start)
            lines = lines.slice(1);
        // skip the closing line with no description
        const lastLine = lines[lines.length - 1];
        if (lastLine !== undefined &&
            lastLine.tokens.description === '' &&
            lastLine.tokens.end.endsWith(markers.end))
            lines = lines.slice(0, -1);
        // description starts at the last line of type definition
        return lines.slice(lines.reduce(lineNo, 0));
    }
    function preserveJoiner(lines, markers = exports.Markers) {
        return getDescriptionLines(lines, markers).map(getDescription).join('\n');
    }
    function dedentJoiner(lines, markers = exports.Markers) {
        // text following the opening marker, tag, type, or name has no indentation of its own
        const isInline = ({ tokens }) => tokens.delimiter === markers.start ||
            tokens.tag + tokens.type + tokens.name !== '';
        const parts = getDescriptionLines(lines, markers).map((line) => {
            const text = getDescription(line);
            return isInline(line)
                ? { text: text.trimStart(), isInline: true }
                : { text, isInline: false };
        });
        const indent = parts
            .filter(({ text, isInline }) => !isInline && text.trim() !== '')
            .reduce((min, { text }) => Math.min(min, text.search(/\S/)), Infinity);
        return parts
            .map(({ text, isInline }) => (isInline ? text : text.slice(indent)))
            .join('\n')
            .replace(/^\s*\n/, '')
            .trimEnd();
    }

    function getParser({ startLine = 0, fence = '```', spacing = 'compact', markers = exports.Markers, tokenizers = [
        tagTokenizer(),
        typeTokenizer(typeof spacing === 'function' ? 'compact' : spacing),
        nameTokenizer(),
        descriptionTokenizer(spacing, markers),
    ], } = {}) {
        if (startLine < 0 || startLine % 1 > 0)
            throw new Error('Invalid startLine');
        const parseSource = getParser$2({ startLine, markers });
        const parseBlock = getParser$3({ fence });
        const parseSpec = getParser$1({ tokenizers });
        const joinDescription = getJoiner(spacing);
        return function (source) {
            const blocks = [];
            const addBlock = (lines) => {
                const sections = parseBlock(lines);
                const specs = sections.slice(1).map(parseSpec);
                blocks.push({
                    description: joinDescription(sections[0], markers),
                    tags: specs,
                    source: lines,
                    problems: specs.reduce((acc, spec) => acc.concat(spec.problems), []),
                });
            };
            for (const line of splitLines(source)) {
                let rest = line;
                let lines = parseSource(rest);
                // there may be more blocks in the same line
                while (lines !== null) {
                    addBlock(lines);
                    rest = rest.slice(lines[lines.length - 1].source.length);
                    lines = rest === '' ? null : parseSource.remainder(rest);
                }
            }
            return blocks;
        };
    }

    function join(tokens) {
        return (tokens.start +
            tokens.delimiter +
            tokens.postDelimiter +
            tokens.tag +
            tokens.postTag +
            tokens.type +
            tokens.postType +
            tokens.name +
            tokens.postName +
            tokens.description +
            tokens.end +
            tokens.lineEnd);
    }
    function getStringifier() {
        return (source) => (Array.isArray(source) ? source : source.source)
            .map(({ tokens }) => join(tokens))
            .join('\n');
    }

    var __rest$2 = (window && window.__rest) || function (s, e) {
        var t = {};
        for (var p in s) if (Object.prototype.hasOwnProperty.call(s, p) && e.indexOf(p) < 0)
            t[p] = s[p];
        if (s != null && typeof Object.getOwnPropertySymbols === "function")
            for (var i = 0, p = Object.getOwnPropertySymbols(s); i < p.length; i++) {
                if (e.indexOf(p[i]) < 0 && Object.prototype.propertyIsEnumerable.call(s, p[i]))
                    t[p[i]] = s[p[i]];
            }
        return t;
    };
    const zeroWidth$1 = {
        start: 0,
        tag: 0,
        type: 0,
        name: 0,
    };
    const getWidth = (markers = exports.Markers) => (w, { tokens: t }) => ({
        start: t.delimiter === markers.start ? t.start.length : w.start,
        tag: Math.max(w.tag, t.tag.length),
        type: Math.max(w.type, t.type.length),
        name: Math.max(w.name, t.name.length),
    });
    const space = (len) => ''.padStart(len, ' ');
    function align$1(markers = exports.Markers) {
        let intoTags = false;
        let w;
        function update(line) {
            const tokens = Object.assign({}, line.tokens);
            if (tokens.tag !== '')
                intoTags = true;
            const isEmpty = tokens.tag === '' &&
                tokens.name === '' &&
                tokens.type === '' &&
                tokens.description === '';
            // dangling '*/', or an empty one-liner
            if (tokens.end !== '' && isEmpty) {
                const isOpening = tokens.delimiter === markers.start;
                tokens.start = space(isOpening ? w.start : w.start + 1);
                return Object.assign(Object.assign({}, line), { tokens });
            }
            switch (tokens.delimiter) {
                case markers.start:
                    tokens.start = space(w.start);
                    break;
                case markers.delim:
                    tokens.start = space(w.start + 1);
                    break;
                default:
                    tokens.delimiter = '';
                    tokens.start = space(w.start + 2); // compensate delimiter
            }
            if (!intoTags) {
                tokens.postDelimiter = tokens.description === '' ? '' : ' ';
                return Object.assign(Object.assign({}, line), { tokens });
            }
            const nothingAfter = {
                delim: false,
                tag: false,
                type: false,
                name: false,
            };
            // strip the whitespace on right, unless it separates the end marker
            const trimEnd = (post) => (tokens.end === '' ? '' : post);
            if (tokens.description === '') {
                nothingAfter.name = true;
                tokens.postName = trimEnd(tokens.postName);
                if (tokens.name === '') {
                    nothingAfter.type = true;
                    tokens.postType = trimEnd(tokens.postType);
                    if (tokens.type === '') {
                        nothingAfter.tag = true;
                        tokens.postTag = trimEnd(tokens.postTag);
                        if (tokens.tag === '') {
                            nothingAfter.delim = true;
                        }
                    }
                }
            }
            tokens.postDelimiter = nothingAfter.delim ? '' : ' ';
            if (!nothingAfter.tag)
                tokens.postTag = space(w.tag - tokens.tag.length + 1);
            if (!nothingAfter.type)
                tokens.postType = space(w.type - tokens.type.length + 1);
            if (!nothingAfter.name)
                tokens.postName = space(w.name - tokens.name.length + 1);
            return Object.assign(Object.assign({}, line), { tokens });
        }
        return (_a) => {
            var { source } = _a, fields = __rest$2(_a, ["source"]);
            w = source.reduce(getWidth(markers), Object.assign({}, zeroWidth$1));
            intoTags = false;
            return rewireSource(Object.assign(Object.assign({}, fields), { source: source.map(update) }));
        };
    }

    var __rest$1 = (window && window.__rest) || function (s, e) {
        var t = {};
        for (var p in s) if (Object.prototype.hasOwnProperty.call(s, p) && e.indexOf(p) < 0)
            t[p] = s[p];
        if (s != null && typeof Object.getOwnPropertySymbols === "function")
            for (var i = 0, p = Object.getOwnPropertySymbols(s); i < p.length; i++) {
                if (e.indexOf(p[i]) < 0 && Object.prototype.propertyIsEnumerable.call(s, p[i]))
                    t[p[i]] = s[p[i]];
            }
        return t;
    };
    const pull = (offset) => (str) => str.slice(offset);
    const push = (offset) => {
        const space = ''.padStart(offset, ' ');
        return (str) => str + space;
    };
    function indent(pos) {
        let shift;
        const pad = (start) => {
            if (shift === undefined) {
                const offset = pos - start.length;
                shift = offset > 0 ? push(offset) : pull(-offset);
            }
            return shift(start);
        };
        const update = (line) => (Object.assign(Object.assign({}, line), { tokens: Object.assign(Object.assign({}, line.tokens), { start: pad(line.tokens.start) }) }));
        return (_a) => {
            var { source } = _a, fields = __rest$1(_a, ["source"]);
            shift = undefined;
            return rewireSource(Object.assign(Object.assign({}, fields), { source: source.map(update) }));
        };
    }

    var __rest = (window && window.__rest) || function (s, e) {
        var t = {};
        for (var p in s) if (Object.prototype.hasOwnProperty.call(s, p) && e.indexOf(p) < 0)
            t[p] = s[p];
        if (s != null && typeof Object.getOwnPropertySymbols === "function")
            for (var i = 0, p = Object.getOwnPropertySymbols(s); i < p.length; i++) {
                if (e.indexOf(p[i]) < 0 && Object.prototype.propertyIsEnumerable.call(s, p[i]))
                    t[p[i]] = s[p[i]];
            }
        return t;
    };
    function crlf(ending) {
        function update(line) {
            return Object.assign(Object.assign({}, line), { tokens: Object.assign(Object.assign({}, line.tokens), { lineEnd: ending === 'LF' ? '' : '\r' }) });
        }
        return (_a) => {
            var { source } = _a, fields = __rest(_a, ["source"]);
            return rewireSource(Object.assign(Object.assign({}, fields), { source: source.map(update) }));
        };
    }

    function flow(...transforms) {
        return (block) => transforms.reduce((block, t) => t(block), block);
    }

    const zeroWidth = {
        line: 0,
        start: 0,
        delimiter: 0,
        postDelimiter: 0,
        tag: 0,
        postTag: 0,
        name: 0,
        postName: 0,
        type: 0,
        postType: 0,
        description: 0,
        end: 0,
        lineEnd: 0,
    };
    const headers = { lineEnd: 'CR' };
    const fields = Object.keys(zeroWidth);
    const repr = (x) => (isSpace(x) ? `{${x.length}}` : x);
    const frame = (line) => '|' + line.join('|') + '|';
    const align = (width, tokens) => Object.keys(tokens).map((k) => repr(tokens[k]).padEnd(width[k]));
    function inspect({ source }) {
        var _a, _b;
        if (source.length === 0)
            return '';
        const width = Object.assign({}, zeroWidth);
        for (const f of fields)
            width[f] = ((_a = headers[f]) !== null && _a !== void 0 ? _a : f).length;
        for (const { number, tokens } of source) {
            width.line = Math.max(width.line, number.toString().length);
            for (const k of Object.keys(tokens)) {
                width[k] = Math.max(width[k], repr(tokens[k]).length);
            }
        }
        const lines = [[], []];
        for (const f of fields)
            lines[0].push(((_b = headers[f]) !== null && _b !== void 0 ? _b : f).padEnd(width[f]));
        for (const f of fields)
            lines[1].push('-'.padEnd(width[f], '-'));
        for (const { number, tokens } of source) {
            const line = number.toString().padStart(width.line);
            lines.push([line, ...align(width, tokens)]);
        }
        return lines.map(frame).join('\n');
    }

    function parse(source, options = {}) {
        return getParser(options)(source);
    }
    const stringify = getStringifier();
    const transforms = {
        flow: flow,
        align: align$1,
        indent: indent,
        crlf: crlf,
    };
    const tokenizers = {
        tag: tagTokenizer,
        type: typeTokenizer,
        name: nameTokenizer,
        description: descriptionTokenizer,
    };
    const util = { rewireSpecs, rewireSource, seedBlock, seedTokens };

    exports.inspect = inspect;
    exports.parse = parse;
    exports.stringify = stringify;
    exports.tokenizers = tokenizers;
    exports.transforms = transforms;
    exports.util = util;

    return exports;

})({});
