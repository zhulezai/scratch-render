class MarkdownParser {
    static MAX_LINE_LENGTH = 80; // 每行最大字符数

    static truncateText(text) {
        if (text.length > this.MAX_LINE_LENGTH) {
            return text.substring(0, this.MAX_LINE_LENGTH - 3) + '...';
        }
        return text;
    }

    static parseMarkdownLine(line, options = {}) {
        // 调试日志
        console.log('MarkdownParser: 解析行', { line: line.substring(0, 30) + (line.length > 30 ? '...' : ''), options });
        
        // 首先截断过长的行
        if (line.length > this.MAX_LINE_LENGTH) {
            line = this.truncateText(line);
        }

        const segments = [];
        
        // 处理列表项
        if (line.match(/^\s*[-*+]\s/)) {
            const indent = line.match(/^\s*/)[0].length;
            const text = line.replace(/^\s*[-*+]\s/, '');
            segments.push({
                text: '  '.repeat(Math.floor(indent / 2)) + '• ',
                bold: false,
                italic: false
            });
            const remainingSegments = this.parseMarkdownText(text, options);
            segments.push(...remainingSegments);
            return segments;
        }
        
        // 处理标题
        if (line.match(/^#{1,6}\s/)) {
            const level = line.match(/^(#{1,6})\s/)[1].length;
            const text = line.replace(/^#{1,6}\s/, '');
            segments.push({
                text: text,
                bold: true,
                fontSize: options.baseFontSize * (1.3 - (level * 0.1)),
                verticalOffset: 6,
                afterSpacing: 14
            });
            return segments;
        }

        return this.parseMarkdownText(line, options);
    }

    static parseMarkdownText(text, options = {}) {
        const segments = [];
        let currentText = text;
        let position = 0;
        
        while (position < currentText.length) {
            const boldMatch = currentText.slice(position).match(/\*\*(.*?)\*\*/);
            const italicMatch = currentText.slice(position).match(/\*(.*?)\*/);
            const codeMatch = currentText.slice(position).match(/`([^`]+)`/);
            const linkMatch = currentText.slice(position).match(/\[([^\]]+)\]\(([^)]+)\)/);

            const matches = [
                { type: 'bold', match: boldMatch, start: boldMatch ? position + boldMatch.index : Infinity },
                { type: 'italic', match: italicMatch, start: italicMatch ? position + italicMatch.index : Infinity },
                { type: 'code', match: codeMatch, start: codeMatch ? position + codeMatch.index : Infinity },
                { type: 'link', match: linkMatch, start: linkMatch ? position + linkMatch.index : Infinity }
            ].filter(m => m.match);

            const nextMatch = matches.reduce((nearest, current) => 
                current.start < nearest.start ? current : nearest
            , { start: Infinity });

            if (nextMatch.start === Infinity) {
                if (currentText.slice(position)) {
                    segments.push({
                        text: currentText.slice(position),
                        bold: false,
                        italic: false
                    });
                }
                break;
            }

            if (nextMatch.start > position) {
                segments.push({
                    text: currentText.slice(position, nextMatch.start),
                    bold: false,
                    italic: false
                });
            }

            const match = nextMatch.match;
            switch (nextMatch.type) {
                case 'bold':
                    segments.push({
                        text: match[1],
                        bold: true,
                        italic: false
                    });
                    position = nextMatch.start + match[0].length;
                    break;
                case 'italic':
                    segments.push({
                        text: match[1],
                        bold: false,
                        italic: true
                    });
                    position = nextMatch.start + match[0].length;
                    break;
                case 'code':
                    segments.push({
                        text: match[1],
                        code: true
                    });
                    position = nextMatch.start + match[0].length;
                    break;
                case 'link':
                    segments.push({
                        text: match[1],
                        link: true,
                        url: match[2]
                    });
                    position = nextMatch.start + match[0].length;
                    break;
            }
        }
        
        // 调试日志
        console.log('MarkdownParser: 解析结果', { 
            segments: segments.length, 
            firstSegment: segments.length > 0 ? 
                { text: segments[0].text.substring(0, 20) + (segments[0].text.length > 20 ? '...' : ''), type: segments[0].bold ? 'bold' : segments[0].italic ? 'italic' : segments[0].code ? 'code' : segments[0].link ? 'link' : 'normal' } 
                : null 
        });
        
        return segments;
    }
}

module.exports = MarkdownParser; 
