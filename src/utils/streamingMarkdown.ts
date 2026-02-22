const FENCE_RE = /^(\s{0,3})(`{3,}|~{3,})/;
const MATH_FENCE_RE = /^\s*\$\$/;
const MIN_TAIL = 64;

export const splitStableMarkdown = (content: string): { stable: string; tail: string } => {
  if (!content) return { stable: '', tail: '' };

  const lines = content.split('\n');
  let inCodeFence = false;
  let fenceMarker = '';
  let inMathBlock = false;

  let offset = 0;
  let lastSafeBoundary = 0;

  for (const line of lines) {
    if (inCodeFence) {
      const m = line.match(FENCE_RE);
      if (m && m[2][0] === fenceMarker && m[2].length >= 3) inCodeFence = false;
    } else if (inMathBlock) {
      if (MATH_FENCE_RE.test(line)) inMathBlock = false;
    } else {
      const fence = line.match(FENCE_RE);
      if (fence) {
        inCodeFence = true;
        fenceMarker = fence[2][0];
      } else if (MATH_FENCE_RE.test(line) && !/\$\$.*\$\$/.test(line.replace(/^\s*\$\$/, ''))) {
        if (!/^\s*\$\$.*\$\$\s*$/.test(line)) inMathBlock = true;
      } else if (line.trim() === '') {
        const boundary = offset + line.length + 1;
        if (content.length - boundary >= MIN_TAIL) {
          lastSafeBoundary = boundary;
        }
      }
    }
    offset += line.length + 1;
  }

  if (lastSafeBoundary === 0) {
    return { stable: '', tail: content };
  }

  return {
    stable: content.slice(0, lastSafeBoundary),
    tail: content.slice(lastSafeBoundary),
  };
};
