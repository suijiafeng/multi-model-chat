import { useEffect, useRef, useState, type DragEvent } from 'react';

const hasDragFiles = (e: DragEvent<HTMLDivElement>): boolean =>
  Array.from(e.dataTransfer?.types || []).includes('Files');

export interface UseFileDropOptions {
  enabled: boolean;
  sessionId: string | undefined;
  onDropFiles: (files: FileList | File[]) => void;
}

export const useFileDrop = ({ enabled, sessionId, onDropFiles }: UseFileDropOptions) => {
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const dragDepthRef = useRef(0);

  useEffect(() => {
    dragDepthRef.current = 0;
    setIsDraggingFiles(false);
  }, [sessionId]);

  useEffect(() => {
    if (!isDraggingFiles) return undefined;
    const resetDrag = () => {
      dragDepthRef.current = 0;
      setIsDraggingFiles(false);
    };
    window.addEventListener('dragend', resetDrag);
    window.addEventListener('blur', resetDrag);
    return () => {
      window.removeEventListener('dragend', resetDrag);
      window.removeEventListener('blur', resetDrag);
    };
  }, [isDraggingFiles]);

  const handleDragEnter = (e: DragEvent<HTMLDivElement>) => {
    if (!hasDragFiles(e)) return;
    e.preventDefault();
    if (!enabled) return;
    dragDepthRef.current += 1;
    setIsDraggingFiles(true);
  };

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    if (!hasDragFiles(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = enabled ? 'copy' : 'none';
  };

  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    if (!hasDragFiles(e)) return;
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsDraggingFiles(false);
    }
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    if (!hasDragFiles(e)) return;
    e.preventDefault();
    dragDepthRef.current = 0;
    setIsDraggingFiles(false);
    if (enabled && e.dataTransfer?.files?.length) {
      onDropFiles(e.dataTransfer.files);
    }
  };

  return {
    isDraggingFiles,
    handleDragEnter,
    handleDragOver,
    handleDragLeave,
    handleDrop,
  };
};
