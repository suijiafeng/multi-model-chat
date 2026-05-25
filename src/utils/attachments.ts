import i18n from '../locales/i18n';
import type { FileAttachment, ImageAttachment, OpenAiContentPart } from '../types';

const IMAGE_MAX_EDGE = 2000;
export const IMAGE_MAX_DATA_URL_BYTES = 4.5 * 1024 * 1024;
const IMAGE_COMPRESSION_STEPS: ReadonlyArray<{ maxEdge: number; quality: number }> = [
  { maxEdge: 2000, quality: 0.85 },
  { maxEdge: 1600, quality: 0.72 },
  { maxEdge: 1280, quality: 0.6 },
  { maxEdge: 1024, quality: 0.45 },
];

export const estimateDataUrlBytes = (dataUrl: unknown): number => {
  if (typeof dataUrl !== 'string' || !dataUrl) return 0;
  const comma = dataUrl.indexOf(',');
  return comma === -1 ? dataUrl.length : dataUrl.length - comma - 1;
};

export const FILE_TEXT_LIMIT = 60000;
export const IMAGE_ACCEPT = 'image/png,image/jpeg,image/webp,image/gif';
export const FILE_ACCEPT =
  '.pdf,.txt,.md,.markdown,.json,.js,.jsx,.ts,.tsx,.py,.java,.go,.rs,.c,.cpp,.h,.cs,.rb,.php,.sh,.yml,.yaml,.toml,.ini,.xml,.html,.css,.sql,.csv,.log';

const readFileAsDataUrl = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(new Error('读取文件失败'));
    reader.readAsDataURL(file);
  });

const readFileAsText = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(new Error('读取文件失败'));
    reader.readAsText(file);
  });

export const readImageFile = async (file: File): Promise<ImageAttachment> => {
  const rawUrl = await readFileAsDataUrl(file);
  if (file.type === 'image/gif') {
    if (estimateDataUrlBytes(rawUrl) > IMAGE_MAX_DATA_URL_BYTES) {
      throw new Error('GIF 图片体积超过 4.5MB 限制，请压缩后重试');
    }
    return { dataUrl: rawUrl, name: file.name };
  }

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('图片解码失败'));
    el.src = rawUrl;
  });

  const maxEdge = Math.max(img.width, img.height);
  if (maxEdge <= IMAGE_MAX_EDGE && estimateDataUrlBytes(rawUrl) <= IMAGE_MAX_DATA_URL_BYTES) {
    return { dataUrl: rawUrl, name: file.name };
  }

  for (const step of IMAGE_COMPRESSION_STEPS) {
    const scale = Math.min(1, step.maxEdge / maxEdge);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.width * scale));
    canvas.height = Math.max(1, Math.round(img.height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      canvas.width = 0;
      canvas.height = 0;
      throw new Error('无法创建图片压缩画布');
    }
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const latestUrl = canvas.toDataURL('image/jpeg', step.quality);
    canvas.width = 0;
    canvas.height = 0;
    if (estimateDataUrlBytes(latestUrl) <= IMAGE_MAX_DATA_URL_BYTES) {
      return { dataUrl: latestUrl, name: file.name };
    }
  }
  throw new Error('图片压缩后仍超过 4.5MB 限制，请裁剪或更换更小图片');
};

const extractPdfText = async (file: File): Promise<string> => {
  const pdfjs = await import('pdfjs-dist');
  const worker = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;

  const loadingTask = pdfjs.getDocument({ data: await file.arrayBuffer() });
  try {
    const doc = await loadingTask.promise;
    const parts: string[] = [];
    let total = 0;
    for (let i = 1; i <= doc.numPages && total < FILE_TEXT_LIMIT; i++) {
      const page = await doc.getPage(i);
      try {
        const content = await page.getTextContent();
        const text = content.items
          .map((item) => ('str' in item ? item.str : ''))
          .join(' ');
        parts.push(text);
        total += text.length;
      } finally {
        page.cleanup();
      }
    }
    await doc.cleanup().catch(() => {});
    return parts.join('\n\n');
  } finally {
    await loadingTask.destroy().catch(() => {});
  }
};

export const readAttachmentFile = async (file: File): Promise<FileAttachment> => {
  const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
  const raw = isPdf ? await extractPdfText(file) : await readFileAsText(file);
  if (!raw.trim()) {
    throw new Error(i18n.t(isPdf ? 'pdfEmptyTextError' : 'fileEmptyError'));
  }
  const truncated = raw.length > FILE_TEXT_LIMIT;
  return {
    name: file.name,
    size: file.size,
    kind: isPdf ? 'pdf' : 'text',
    textContent: truncated ? raw.slice(0, FILE_TEXT_LIMIT) : raw,
    truncated,
  };
};

export const composeTextWithAttachments = (
  text: string,
  attachments?: readonly FileAttachment[]
): string => {
  if (!attachments?.length) return text;
  const fileBlocks = attachments
    .map(
      (a) =>
        `[附件文件: ${a.name}${a.truncated ? '（内容过长已截断）' : ''}]\n"""\n${a.textContent}\n"""`
    )
    .join('\n\n');
  return `${fileBlocks}\n\n${text}`;
};

export const HISTORICAL_ATTACHMENT_INLINE_LIMIT = 2000;

export const buildUserContent = (
  text: string,
  images?: readonly ImageAttachment[],
  attachments?: readonly FileAttachment[],
  { includeImages = true }: { includeImages?: boolean } = {}
): string | OpenAiContentPart[] => {
  const fullText = composeTextWithAttachments(text, attachments);
  if (!images?.length) return fullText;
  if (!includeImages) {
    const names = images.map((img, idx) => img.name || `image-${idx + 1}`).join(', ');
    const imgNote = `[此前上传的图片: ${names}（已省略原图以适配纯文本模型）]`;
    return fullText.trim() ? `${imgNote}\n\n${fullText}` : imgNote;
  }
  return [
    { type: 'text', text: fullText },
    ...images.map((img): OpenAiContentPart => ({ type: 'image_url', image_url: { url: img.dataUrl } })),
  ];
};

export const buildHistoricalUserContent = (
  text: string,
  images?: readonly ImageAttachment[],
  attachments?: readonly FileAttachment[]
): string => {
  const blocks: string[] = [];
  if (attachments?.length) {
    for (const a of attachments) {
      if ((a.textContent?.length || 0) <= HISTORICAL_ATTACHMENT_INLINE_LIMIT) {
        blocks.push(
          `[附件文件: ${a.name}${a.truncated ? '（内容过长已截断）' : ''}]\n"""\n${a.textContent}\n"""`
        );
      } else {
        blocks.push(
          `[此前上传的附件: ${a.name}（${formatFileSize(a.size)}，已在前文读取，此处省略原文以节省上下文）]`
        );
      }
    }
  }
  if (images?.length) {
    const names = images.map((img, idx) => img.name || `image-${idx + 1}`).join(', ');
    blocks.push(`[此前上传的图片: ${names}（已省略原图以节省上下文）]`);
  }
  if (text.trim()) blocks.push(text);
  return blocks.join('\n\n');
};

export const contentToText = (content: string | readonly OpenAiContentPart[] | unknown): string => {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .filter((part): part is { type: 'text'; text: string } =>
        Boolean(part) && typeof part === 'object' && part.type === 'text' && typeof part.text === 'string'
      )
      .map((part) => part.text)
      .join('\n');
  }
  return '';
};

export const isSupportedFile = (file: Pick<File, 'type' | 'name'>): boolean => {
  if (file.type.startsWith('image/')) {
    return IMAGE_ACCEPT.split(',').includes(file.type);
  }
  const name = file.name.toLowerCase();
  return FILE_ACCEPT.split(',').some((ext) => name.endsWith(ext));
};

export const formatFileSize = (bytes: number | null | undefined): string => {
  if (!bytes && bytes !== 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
};
